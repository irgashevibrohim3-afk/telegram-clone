from fastapi import APIRouter, Body, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.deps import get_current_user, ensure_chat_member
from app.models.user import User
from app.models.chat import Chat
from app.models.chat_member import ChatMember
from app.models.message import Message
from app.models.message_pin import MessagePin
from app.models.chat_invite_link import ChatInviteLink as CIL
from app.services.chat_service import (
    get_user_chats,
    get_chat_by_id,
    create_chat,
    update_chat,
    set_chat_member_status,
    get_chat_members,
    add_chat_members,
    create_invite_link,
    join_chat_by_invite,
    get_unread_count,
)
from app.schemas.chat import (
    ChatCreate,
    ChatOut,
    ChatUpdate,
    InviteLinkCreate,
    InviteLinkOut,
)
from app.services.message_service import get_messages, get_read_counts
from app.schemas.message import MessageOut
from datetime import datetime, timezone

router = APIRouter(prefix="/chats", tags=["chats"])


@router.get("", response_model=list[ChatOut])
async def list_chats(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    include_archived: bool = False,
    limit: int = 50,
    offset: int = 0,
):
    chats = await get_user_chats(db, current_user.id, include_archived, limit, offset)
    result = []
    for chat in chats:
        last_msg_result = await db.execute(
            select(Message)
            .where(Message.chat_id == chat.id)
            .where(Message.deleted_for_all.is_(False))
            .order_by(Message.created_at.desc())
            .limit(1)
        )
        last_msg = last_msg_result.scalar_one_or_none()

        unread = await get_unread_count(db, chat.id, current_user.id)

        title = chat.title
        photo_url = chat.photo_url
        if chat.type == "private":
            member_result = await db.execute(
                select(ChatMember)
                .where(ChatMember.chat_id == chat.id, ChatMember.user_id != current_user.id)
                .options(selectinload(ChatMember.user))
            )
            member = member_result.scalar_one_or_none()
            if member and member.user:
                title = f"{member.user.first_name or ''} {member.user.last_name or ''}".strip() or member.user.username
                photo_url = member.user.avatar_url

        result.append(
            ChatOut(
                id=chat.id,
                type=chat.type,
                title=title,
                description=chat.description,
                photo_url=photo_url,
                creator_id=chat.creator_id,
                is_archived=False,
                is_muted=False,
                pinned=False,
                unread_count=unread,
                last_message_id=last_msg.id if last_msg else None,
                last_message_preview=last_msg.text[:100] if last_msg and last_msg.text else None,
                last_message_at=last_msg.created_at if last_msg else None,
                created_at=chat.created_at,
                updated_at=chat.updated_at,
            )
        )
    return result


@router.post("", response_model=ChatOut, status_code=status.HTTP_201_CREATED)
async def create_chat_endpoint(
    data: ChatCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    chat = await create_chat(db, current_user, data)
    return ChatOut(
        id=chat.id,
        type=chat.type,
        title=chat.title,
        description=chat.description,
        photo_url=chat.photo_url,
        creator_id=chat.creator_id,
        is_archived=False,
        is_muted=False,
        pinned=False,
        unread_count=0,
        last_message_id=None,
        last_message_preview=None,
        last_message_at=None,
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


@router.get("/{chat_id}", response_model=ChatOut)
async def get_chat(
    chat_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    member = await ensure_chat_member(db, current_user, chat_id)
    chat = await get_chat_by_id(db, chat_id)
    if not chat:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Чат не найден")

    unread = await get_unread_count(db, chat.id, current_user.id)

    return ChatOut(
        id=chat.id,
        type=chat.type,
        title=chat.title,
        description=chat.description,
        photo_url=chat.photo_url,
        creator_id=chat.creator_id,
        is_archived=False,
        is_muted=member.is_muted,
        pinned=member.pinned,
        unread_count=unread,
        last_message_id=None,
        last_message_preview=None,
        last_message_at=None,
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


@router.patch("/{chat_id}", response_model=ChatOut)
async def update_chat_endpoint(
    chat_id: int,
    data: ChatUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    chat = await update_chat(db, chat_id, current_user.id, data)
    if not chat:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Нет прав на изменение чата")
    return ChatOut(
        id=chat.id,
        type=chat.type,
        title=chat.title,
        description=chat.description,
        photo_url=chat.photo_url,
        creator_id=chat.creator_id,
        is_archived=False,
        is_muted=False,
        pinned=False,
        unread_count=0,
        last_message_id=None,
        last_message_preview=None,
        last_message_at=None,
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


@router.post("/{chat_id}/mute", status_code=status.HTTP_204_NO_CONTENT)
async def mute_chat(
    chat_id: int,
    is_muted: bool,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await set_chat_member_status(db, chat_id, current_user.id, current_user.id, is_muted=is_muted)


@router.post("/{chat_id}/pin", status_code=status.HTTP_204_NO_CONTENT)
async def pin_chat(
    chat_id: int,
    pinned: bool,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await set_chat_member_status(db, chat_id, current_user.id, current_user.id, pinned=pinned)


@router.get("/{chat_id}/members", response_model=list[dict])
async def list_members(
    chat_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = 100,
    offset: int = 0,
):
    await ensure_chat_member(db, current_user, chat_id)
    members = await get_chat_members(db, chat_id, limit, offset)
    return [
        {
            "id": m.id,
            "user_id": m.user_id,
            "username": m.user.username,
            "first_name": m.user.first_name,
            "last_name": m.user.last_name,
            "avatar_url": m.user.avatar_url,
            "is_online": m.user.is_online,
            "last_read_message_id": m.last_read_message_id,
            "last_seen_at": m.user.last_seen_at.isoformat() if m.user.last_seen_at else None,
            "role": m.role,
            "is_muted": m.is_muted,
            "joined_at": m.joined_at,
        }
        for m in members
    ]


@router.post("/{chat_id}/members", status_code=status.HTTP_204_NO_CONTENT)
async def add_members(
    chat_id: int,
    user_ids: list[int] = Body(..., embed=True),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ok = await add_chat_members(db, chat_id, current_user.id, user_ids)
    if not ok:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Нет прав или чат не найден")


@router.post("/{chat_id}/invite-link", response_model=InviteLinkOut)
async def create_invite_link_endpoint(
    chat_id: int,
    data: InviteLinkCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        code = await create_invite_link(db, chat_id, current_user.id, data)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

    result = await db.execute(select(CIL).where(CIL.invite_code == code))
    link = result.scalar_one_or_none()
    return InviteLinkOut(
        id=link.id,
        invite_code=link.invite_code,
        chat_id=link.chat_id,
        expires_at=link.expires_at,
        usage_limit=link.usage_limit,
        used_count=link.used_count,
        created_at=link.created_at,
    )


@router.post("/join/{invite_code}", response_model=ChatOut)
async def join_by_invite(
    invite_code: str,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    chat = await join_chat_by_invite(db, current_user.id, invite_code)
    if not chat:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Неверная или истёкшая ссылка")
    return ChatOut(
        id=chat.id,
        type=chat.type,
        title=chat.title,
        description=chat.description,
        photo_url=chat.photo_url,
        creator_id=chat.creator_id,
        is_archived=False,
        is_muted=False,
        pinned=False,
        unread_count=0,
        last_message_id=None,
        last_message_preview=None,
        last_message_at=None,
        created_at=chat.created_at,
        updated_at=chat.updated_at,
    )


@router.get("/{chat_id}/messages", response_model=list[MessageOut])
async def get_chat_messages(
    chat_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = 50,
    offset: int = 0,
    before_message_id: Optional[int] = None,
):
    await ensure_chat_member(db, current_user, chat_id)
    messages = await get_messages(db, chat_id, current_user.id, limit, offset, before_message_id)

    # Отправителя подгружаем явно — иначе sender_username/first_name придут null
    sender_ids = {m.sender_id for m in messages}
    users = {}
    if sender_ids:
        result = await db.execute(select(User).where(User.id.in_(sender_ids)))
        users = {u.id: u for u in result.scalars().all()}

    read_counts = await get_read_counts(db, chat_id, messages)
    pin_result = await db.execute(
        select(MessagePin.message_id).where(MessagePin.chat_id == chat_id)
    )
    pinned_ids = {row[0] for row in pin_result.all()}

    out = []
    for m in messages:
        sender = users.get(m.sender_id)
        out.append(MessageOut(
            id=m.id,
            chat_id=m.chat_id,
            sender_id=m.sender_id,
            sender_username=sender.username if sender else None,
            sender_first_name=sender.first_name if sender else None,
            sender_last_name=sender.last_name if sender else None,
            sender_avatar_url=sender.avatar_url if sender else None,
            reply_to_message_id=m.reply_to_message_id,
            forward_from_message_id=m.forward_from_message_id,
            forward_from_chat_id=m.forward_from_chat_id,
            text=m.text,
            text_html=m.text_html,
            media_type=m.media_type,
            media_url=m.media_url,
            media_file_name=m.media_file_name,
            media_file_size=m.media_file_size,
            mime_type=m.mime_type,
            duration=m.duration,
            width=m.width,
            height=m.height,
            thumbnail_url=m.thumbnail_url,
            edited_at=m.edited_at,
            deleted_at=m.deleted_at,
            deleted_for_all=m.deleted_for_all,
            created_at=m.created_at,
            reactions=[],
            read_count=read_counts.get(m.id, 0),
            is_pinned=m.id in pinned_ids,
        ))
    return out
