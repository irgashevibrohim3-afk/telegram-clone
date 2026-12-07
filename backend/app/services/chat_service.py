from typing import Optional, List
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func
from sqlalchemy.orm import selectinload
from datetime import datetime, timezone

from app.models.chat import Chat
from app.models.chat_member import ChatMember
from app.models.message import Message
from app.models.user import User
from app.schemas.chat import ChatCreate, ChatUpdate, InviteLinkCreate
from app.models.chat_invite_link import ChatInviteLink as CIL
import secrets


async def get_user_chats(
    db: AsyncSession,
    user_id: int,
    include_archived: bool = False,
    limit: int = 50,
    offset: int = 0,
) -> List[Chat]:
    """Список чатов пользователя."""
    query = (
        select(Chat)
        .join(ChatMember, ChatMember.chat_id == Chat.id)
        .where(ChatMember.user_id == user_id)
        .options(selectinload(Chat.members).selectinload(ChatMember.user))
        .order_by(Chat.updated_at.desc())
        .limit(limit)
        .offset(offset)
    )
    result = await db.execute(query)
    return result.scalars().all()


async def get_chat_by_id(db: AsyncSession, chat_id: int) -> Optional[Chat]:
    result = await db.execute(select(Chat).where(Chat.id == chat_id))
    return result.scalar_one_or_none()


async def create_chat(
    db: AsyncSession,
    creator: User,
    data: ChatCreate,
) -> Chat:
    """Создаёт личный чат, группу или канал."""
    # Личный чат: если у этих двоих уже есть диалог — возвращаем его,
    # а не плодим дубли при каждом клике по пользователю из поиска.
    if data.type == "private" and data.participant_ids and len(data.participant_ids) == 1:
        other_id = data.participant_ids[0]
        if other_id != creator.id:
            both_members = (
                select(ChatMember.chat_id)
                .where(ChatMember.user_id.in_([creator.id, other_id]))
                .group_by(ChatMember.chat_id)
                .having(func.count(ChatMember.user_id) == 2)
            )
            result = await db.execute(
                select(Chat)
                .where(Chat.id.in_(both_members), Chat.type == "private")
                .order_by(Chat.updated_at.desc())
                .limit(1)
            )
            existing = result.scalar_one_or_none()
            if existing:
                return existing

    chat = Chat(
        type=data.type,
        title=data.title,
        description=data.description,
        creator_id=creator.id,
    )
    db.add(chat)
    await db.flush()

    owner_member = ChatMember(
        chat_id=chat.id,
        user_id=creator.id,
        role="owner",
    )
    db.add(owner_member)

    if data.participant_ids:
        for uid in data.participant_ids:
            if uid == creator.id:
                continue
            member = ChatMember(chat_id=chat.id, user_id=uid, role="member")
            db.add(member)

    await db.commit()
    await db.refresh(chat)
    return chat


async def update_chat(
    db: AsyncSession,
    chat_id: int,
    user_id: int,
    data: ChatUpdate,
) -> Optional[Chat]:
    """Обновляет настройки чата (владелец/админ)."""
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == user_id,
            ChatMember.role.in_(["owner", "admin"]),
        )
    )
    member = result.scalar_one_or_none()
    if not member:
        return None

    result = await db.execute(select(Chat).where(Chat.id == chat_id))
    chat = result.scalar_one_or_none()
    if not chat:
        return None

    if data.title is not None:
        chat.title = data.title
    if data.description is not None:
        chat.description = data.description

    await db.commit()
    await db.refresh(chat)
    return chat


async def set_chat_member_status(
    db: AsyncSession,
    chat_id: int,
    user_id: int,
    actor_id: int,
    is_muted: Optional[bool] = None,
    pinned: Optional[bool] = None,
) -> Optional[ChatMember]:
    """Мут, закрепление для участника чата."""
    if actor_id != user_id:
        result = await db.execute(
            select(ChatMember).where(
                ChatMember.chat_id == chat_id,
                ChatMember.user_id == actor_id,
                ChatMember.role.in_(["owner", "admin"]),
            )
        )
        if not result.scalar_one_or_none():
            return None

    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == user_id,
        )
    )
    member = result.scalar_one_or_none()
    if not member:
        return None

    if is_muted is not None:
        member.is_muted = is_muted
    if pinned is not None:
        member.pinned = pinned

    await db.commit()
    await db.refresh(member)
    return member


async def get_chat_members(
    db: AsyncSession,
    chat_id: int,
    limit: int = 100,
    offset: int = 0,
) -> List[ChatMember]:
    """Список участников чата."""
    result = await db.execute(
        select(ChatMember)
        .where(ChatMember.chat_id == chat_id)
        .options(selectinload(ChatMember.user))
        .limit(limit)
        .offset(offset)
    )
    return result.scalars().all()


async def add_chat_members(
    db: AsyncSession,
    chat_id: int,
    actor_id: int,
    user_ids: List[int],
) -> bool:
    """Добавить участников в группу/канал."""
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == actor_id,
            ChatMember.role.in_(["owner", "admin"]),
        )
    )
    if not result.scalar_one_or_none():
        return False

    result = await db.execute(select(Chat).where(Chat.id == chat_id))
    chat = result.scalar_one_or_none()
    if not chat or chat.type not in ("group", "channel"):
        return False

    for uid in user_ids:
        exists = await db.execute(
            select(ChatMember).where(
                ChatMember.chat_id == chat_id,
                ChatMember.user_id == uid,
            )
        )
        if exists.scalar_one_or_none():
            continue
        member = ChatMember(chat_id=chat.id, user_id=uid, role="member")
        db.add(member)

    await db.commit()
    return True


async def create_invite_link(
    db: AsyncSession,
    chat_id: int,
    creator_id: int,
    data: InviteLinkCreate,
) -> str:
    """Создаёт пригласительную ссылку для чата."""
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == creator_id,
            ChatMember.role.in_(["owner", "admin"]),
        )
    )
    if not result.scalar_one_or_none():
        raise ValueError("Нет прав на создание приглашения")

    invite_code = secrets.token_urlsafe(16)

    invite = CIL(
        chat_id=chat_id,
        invite_code=invite_code,
        creator_id=creator_id,
        expires_at=data.expires_at,
        usage_limit=data.usage_limit,
    )
    db.add(invite)
    await db.commit()
    return invite_code


async def join_chat_by_invite(
    db: AsyncSession,
    user_id: int,
    invite_code: str,
) -> Optional[Chat]:
    """Присоединиться к чату по пригласительной ссылке."""
    result = await db.execute(
        select(CIL).where(CIL.invite_code == invite_code)
    )
    link = result.scalar_one_or_none()
    if not link:
        return None

    if link.expires_at and link.expires_at < datetime.now(timezone.utc):
        return None

    if link.usage_limit and link.used_count >= link.usage_limit:
        return None

    exists = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == link.chat_id,
            ChatMember.user_id == user_id,
        )
    )
    if exists.scalar_one_or_none():
        return None

    member = ChatMember(chat_id=link.chat_id, user_id=user_id, role="member")
    db.add(member)

    link.used_count += 1
    db.add(link)

    await db.commit()

    result = await db.execute(select(Chat).where(Chat.id == link.chat_id))
    return result.scalar_one_or_none()


async def get_unread_count(
    db: AsyncSession,
    chat_id: int,
    user_id: int,
) -> int:
    """Количество непрочитанных сообщений в чате."""
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == user_id,
        )
    )
    member = result.scalar_one_or_none()
    if not member:
        return 0

    last_read_id = member.last_read_message_id or 0
    result = await db.execute(
        select(func.count(Message.id)).where(
            Message.chat_id == chat_id,
            Message.id > last_read_id,
            Message.sender_id != user_id,
            Message.deleted_for_all.is_(False),
        )
    )
    return result.scalar() or 0
