from typing import Optional, List
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, desc, update
from sqlalchemy.orm import selectinload
from datetime import datetime, timezone

from app.models.message import Message
from app.models.message_reaction import MessageReaction
from app.models.message_read import MessageRead
from app.models.message_deletion import MessageDeletion
from app.models.message_pin import MessagePin
from app.models.chat import Chat
from app.models.chat_member import ChatMember
from app.models.user import User
from app.schemas.message import MessageCreate, MessageUpdate, MessageReactionCreate


async def send_message(
    db: AsyncSession,
    sender: User,
    data: MessageCreate,
) -> Message:
    """Отправляет сообщение в чат."""
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == data.chat_id,
            ChatMember.user_id == sender.id,
        )
    )
    if not result.scalar_one_or_none():
        raise ValueError("Нет доступа к этому чату")

    message = Message(
        chat_id=data.chat_id,
        sender_id=sender.id,
        reply_to_message_id=data.reply_to_message_id,
        forward_from_message_id=data.forward_from_message_id,
        forward_from_chat_id=None,
        text=data.text,
        text_html=data.text,
        media_type=data.media_type,
        media_url=data.media_url,
        media_file_name=data.media_file_name,
        media_file_size=data.media_file_size,
        mime_type=data.mime_type,
        duration=data.duration,
        width=data.width,
        height=data.height,
        thumbnail_url=data.thumbnail_url,
    )
    db.add(message)
    await db.flush()

    result = await db.execute(select(Chat).where(Chat.id == data.chat_id))
    chat = result.scalar_one_or_none()
    if chat:
        chat.updated_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(message)
    return message


async def get_messages(
    db: AsyncSession,
    chat_id: int,
    user_id: int,
    limit: int = 50,
    offset: int = 0,
    before_message_id: Optional[int] = None,
) -> List[Message]:
    """Пагинация истории сообщений."""
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == user_id,
        )
    )
    if not result.scalar_one_or_none():
        raise ValueError("Нет доступа к чату")

    # Не показываем сообщения, удалённые этим пользователем для себя
    deleted_for_me = (
        select(MessageDeletion.id)
        .where(
            MessageDeletion.message_id == Message.id,
            MessageDeletion.user_id == user_id,
        )
        .exists()
    )

    query = (
        select(Message)
        .where(Message.chat_id == chat_id)
        .where(~deleted_for_me)
        .where(Message.deleted_for_all.is_(False))
        .options(
            selectinload(Message.sender),
            selectinload(Message.reactions),
        )
        .order_by(desc(Message.created_at))
    )

    if before_message_id:
        result = await db.execute(select(Message).where(Message.id == before_message_id))
        ref = result.scalar_one_or_none()
        if ref:
            query = query.where(Message.created_at < ref.created_at)

    query = query.limit(limit).offset(offset)

    result = await db.execute(query)
    return result.scalars().all()


async def get_read_counts(
    db: AsyncSession,
    chat_id: int,
    messages: List[Message],
) -> dict:
    """Сколько собеседников прочитало каждое сообщение.

    Читателем считаем участника (кроме отправителя), чей
    last_read_message_id >= id сообщения — mark_message_read двигает
    этот указатель, поэтому посчитанные так галочки не врут: одно
    ✓ = доставлено, два ✓ = прочитано.
    """
    if not messages:
        return {}
    result = await db.execute(
        select(ChatMember).where(ChatMember.chat_id == chat_id)
    )
    members = result.scalars().all()
    counts = {}
    for m in messages:
        counts[m.id] = sum(
            1
            for mb in members
            if mb.user_id != m.sender_id
            and (mb.last_read_message_id or 0) >= m.id
        )
    return counts


async def edit_message(
    db: AsyncSession,
    message_id: int,
    user_id: int,
    data: MessageUpdate,
) -> Optional[Message]:
    """Редактирование текста сообщения."""
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message:
        return None
    if message.sender_id != user_id:
        raise ValueError("Нельзя редактировать чужое сообщение")

    message.text = data.text
    message.text_html = data.text
    message.edited_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(message)
    return message


async def delete_message(
    db: AsyncSession,
    message_id: int,
    user_id: int,
    for_all: bool = False,
) -> bool:
    """Удаление сообщения."""
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message:
        return False

    if for_all:
        if message.sender_id != user_id:
            result = await db.execute(
                select(ChatMember).where(
                    ChatMember.chat_id == message.chat_id,
                    ChatMember.user_id == user_id,
                    ChatMember.role.in_(["owner", "admin"]),
                )
            )
            if not result.scalar_one_or_none():
                raise ValueError("Нельзя удалить чужое сообщение для всех")
        message.deleted_at = datetime.now(timezone.utc)
        message.deleted_for_all = True
    else:
        # Удаление только для себя — отдельная строка на пользователя:
        # сообщение остаётся у остальных участников чата.
        exists = await db.execute(
            select(MessageDeletion).where(
                MessageDeletion.message_id == message_id,
                MessageDeletion.user_id == user_id,
            )
        )
        if not exists.scalar_one_or_none():
            db.add(MessageDeletion(message_id=message_id, user_id=user_id))

    await db.commit()
    return True


async def add_reaction(
    db: AsyncSession,
    message_id: int,
    user_id: int,
    data: MessageReactionCreate,
) -> bool:
    """Добавить или убрать реакцию эмодзи."""
    result = await db.execute(select(Message).where(Message.id == message_id))
    if not result.scalar_one_or_none():
        return False

    result = await db.execute(
        select(MessageReaction).where(
            MessageReaction.message_id == message_id,
            MessageReaction.user_id == user_id,
            MessageReaction.emoji == data.emoji,
        )
    )
    existing = result.scalar_one_or_none()

    if existing:
        await db.execute(
            MessageReaction.__table__.delete().where(
                MessageReaction.id == existing.id
            )
        )
    else:
        reaction = MessageReaction(
            message_id=message_id,
            user_id=user_id,
            emoji=data.emoji,
        )
        db.add(reaction)

    await db.commit()
    return True


async def mark_message_read(
    db: AsyncSession,
    message_id: int,
    user_id: int,
) -> bool:
    """Пометить сообщение прочитанным."""
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message:
        return False

    exists = await db.execute(
        select(MessageRead).where(
            MessageRead.message_id == message_id,
            MessageRead.user_id == user_id,
        )
    )
    if exists.scalar_one_or_none():
        return True

    read = MessageRead(message_id=message_id, user_id=user_id)
    db.add(read)

    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == message.chat_id,
            ChatMember.user_id == user_id,
        )
    )
    member = result.scalar_one_or_none()
    if member:
        member.last_read_message_id = max(member.last_read_message_id or 0, message_id)

    await db.commit()
    return True


async def search_messages(
    db: AsyncSession,
    chat_id: Optional[int],
    query: str,
    user_id: int,
    limit: int = 50,
    offset: int = 0,
) -> List[Message]:
    """Поиск сообщений."""
    like = f"%{query}%"
    base = select(Message).where(
        (Message.text.ilike(like)) | (Message.text_html.ilike(like))
    ).where(Message.deleted_at.is_(None))

    if chat_id:
        result = await db.execute(
            select(ChatMember).where(
                ChatMember.chat_id == chat_id,
                ChatMember.user_id == user_id,
            )
        )
        if not result.scalar_one_or_none():
            raise ValueError("Нет доступа к чату")
        base = base.where(Message.chat_id == chat_id)

    base = base.order_by(desc(Message.created_at)).limit(limit).offset(offset)

    result = await db.execute(base)
    return result.scalars().all()


async def pin_message(
    db: AsyncSession,
    chat_id: int,
    message_id: int,
    user_id: int,
) -> bool:
    """Закрепить сообщение в чате. Как в Telegram: закреплённое одно —
    новое закрепление заменяет предыдущее."""
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message or message.chat_id != chat_id:
        return False

    await db.execute(
        MessagePin.__table__.delete().where(MessagePin.chat_id == chat_id)
    )
    await db.flush()
    pin = MessagePin(chat_id=chat_id, message_id=message_id, pinned_by=user_id)
    db.add(pin)
    await db.commit()
    return True


async def unpin_message(
    db: AsyncSession,
    chat_id: int,
    message_id: int,
) -> bool:
    """Открепить сообщение."""
    await db.execute(
        MessagePin.__table__.delete().where(
            MessagePin.chat_id == chat_id,
            MessagePin.message_id == message_id,
        )
    )
    await db.commit()
    return True
