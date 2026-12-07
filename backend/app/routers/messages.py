from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.ext.asyncio import AsyncSession
from typing import Optional, List

from app.database import get_db
from app.deps import get_current_user, ensure_chat_member, ensure_message_owner_or_member
from app.models.user import User
from app.models.message import Message
from app.models.message_pin import MessagePin
from app.models.chat_member import ChatMember
from app.services.message_service import (
    send_message,
    get_messages as svc_get_messages,
    get_read_counts,
    edit_message,
    delete_message,
    add_reaction,
    mark_message_read,
    search_messages,
    pin_message,
    unpin_message,
)
from app.services.chat_service import get_chat_members
from app.websocket.manager import manager
from app.schemas.message import (
    MessageCreate,
    MessageOut,
    MessageUpdate,
    MessageReactionCreate,
)
from sqlalchemy import select
from sqlalchemy.orm import selectinload

router = APIRouter(prefix="/messages", tags=["messages"])


async def broadcast_event(
    db: AsyncSession,
    chat_id: int,
    event_type: str,
    payload: dict,
    exclude_id: Optional[int] = None,
) -> None:
    """
    Рассылает realtime-событие всем участникам чата, которые сейчас онлайн.
    Ошибки здесь не должны ронять основной запрос — поэтому всё в try.
    """
    try:
        members = await get_chat_members(db, chat_id)
        for member in members:
            if exclude_id is not None and member.user_id == exclude_id:
                continue
            await manager.send_personal_message(
                {"type": event_type, "payload": payload},
                member.user_id,
            )
    except Exception:
        pass


def _message_to_out(m: Message, sender: Optional[User], is_pinned: bool = False) -> MessageOut:
    """Собирает MessageOut из модели Message (реакции не подгружаются — считаются пустыми)."""
    return MessageOut(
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
        read_count=0,
        is_pinned=is_pinned,
    )


@router.post("", response_model=MessageOut, status_code=status.HTTP_201_CREATED)
async def send_message_endpoint(
    data: MessageCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        message = await send_message(db, current_user, data)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))

    result = await db.execute(
        select(Message)
        .where(Message.id == message.id)
        .options(selectinload(Message.sender))
    )
    message = result.scalar_one()

    # Realtime: сообщение сразу появляется у собеседника без перезагрузки
    await broadcast_event(
        db,
        message.chat_id,
        "new_message",
        {
            "chat_id": message.chat_id,
            "message_id": message.id,
            "text": message.text,
            "sender_id": message.sender_id,
            "sender_name": message.sender.first_name or message.sender.username,
        },
        exclude_id=message.sender_id,
    )

    # Push-уведомления остальным участникам (ошибки пуша не ломают отправку)
    try:
        from app.services.push_service import send_push_to_user

        _members = await get_chat_members(db, message.chat_id)
        _title = message.sender.first_name or message.sender.username
        _body = (message.text or "")[:120] or "📎 Вложение"
        for _mb in _members:
            if _mb.user_id != message.sender_id:
                await send_push_to_user(db, _mb.user_id, _title, _body, "/")
    except Exception:
        pass

    return MessageOut(
        id=message.id,
        chat_id=message.chat_id,
        sender_id=message.sender_id,
        sender_username=message.sender.username,
        sender_first_name=message.sender.first_name,
        sender_last_name=message.sender.last_name,
        sender_avatar_url=message.sender.avatar_url,
        reply_to_message_id=message.reply_to_message_id,
        forward_from_message_id=message.forward_from_message_id,
        forward_from_chat_id=message.forward_from_chat_id,
        text=message.text,
        text_html=message.text_html,
        media_type=message.media_type,
        media_url=message.media_url,
        media_file_name=message.media_file_name,
        media_file_size=message.media_file_size,
        mime_type=message.mime_type,
        duration=message.duration,
        width=message.width,
        height=message.height,
        thumbnail_url=message.thumbnail_url,
        edited_at=message.edited_at,
        deleted_at=message.deleted_at,
        deleted_for_all=message.deleted_for_all,
        created_at=message.created_at,
        reactions=[],
        read_count=0,
    )


@router.get("", response_model=List[MessageOut])
async def list_messages(
    chat_id: int = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = Query(50, le=100),
    offset: int = Query(0, ge=0),
    before_message_id: Optional[int] = Query(None),
):
    await ensure_chat_member(db, current_user, chat_id)
    messages = await svc_get_messages(db, chat_id, current_user.id, limit, offset, before_message_id)

    sender_ids = {m.sender_id for m in messages}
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


@router.patch("/{message_id}", response_model=MessageOut)
async def edit_message_endpoint(
    message_id: int,
    data: MessageUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        message = await edit_message(db, message_id, current_user.id, data)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    if not message:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сообщение не найдено")

    await broadcast_event(
        db,
        message.chat_id,
        "message_edited",
        {"chat_id": message.chat_id, "message_id": message.id, "text": message.text},
    )

    return MessageOut(
        id=message.id,
        chat_id=message.chat_id,
        sender_id=message.sender_id,
        sender_username=None,
        sender_first_name=None,
        sender_last_name=None,
        sender_avatar_url=None,
        reply_to_message_id=message.reply_to_message_id,
        forward_from_message_id=message.forward_from_message_id,
        forward_from_chat_id=message.forward_from_chat_id,
        text=message.text,
        text_html=message.text_html,
        media_type=message.media_type,
        media_url=message.media_url,
        media_file_name=message.media_file_name,
        media_file_size=message.media_file_size,
        mime_type=message.mime_type,
        duration=message.duration,
        width=message.width,
        height=message.height,
        thumbnail_url=message.thumbnail_url,
        edited_at=message.edited_at,
        deleted_at=message.deleted_at,
        deleted_for_all=message.deleted_for_all,
        created_at=message.created_at,
        reactions=[],
        read_count=0,
    )


@router.delete("/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message_endpoint(
    message_id: int,
    for_all: bool = Query(False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    # chat_id нужен ДО удаления — иначе некому расслать событие
    row = await db.execute(select(Message).where(Message.id == message_id))
    msg_before = row.scalar_one_or_none()

    try:
        ok = await delete_message(db, message_id, current_user.id, for_all=for_all)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(e))
    if not ok:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сообщение не найдено")

    if for_all and msg_before:
        await broadcast_event(
            db,
            msg_before.chat_id,
            "message_deleted",
            {"chat_id": msg_before.chat_id, "message_id": message_id},
        )


@router.post("/{message_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def read_message(
    message_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await mark_message_read(db, message_id, current_user.id)
    row = await db.execute(select(Message.chat_id).where(Message.id == message_id))
    chat_id = row.scalar_one_or_none()
    if chat_id:
        await broadcast_event(
            db,
            chat_id,
            "message_read",
            {"chat_id": chat_id, "message_id": message_id, "reader_id": current_user.id},
        )


@router.post("/{message_id}/reactions", status_code=status.HTTP_204_NO_CONTENT)
async def add_reaction_endpoint(
    message_id: int,
    data: MessageReactionCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    data.message_id = message_id
    await add_reaction(db, message_id, current_user.id, data)
    row = await db.execute(select(Message.chat_id).where(Message.id == message_id))
    chat_id = row.scalar_one_or_none()
    if chat_id:
        await broadcast_event(
            db,
            chat_id,
            "reaction_updated",
            {"chat_id": chat_id, "message_id": message_id, "emoji": data.emoji},
        )


@router.get("/search", response_model=List[MessageOut])
async def search_messages_endpoint(
    q: str = Query(..., min_length=1, max_length=256),
    chat_id: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = Query(50, le=100),
    offset: int = Query(0, ge=0),
):
    messages = await search_messages(db, chat_id, q, current_user.id, limit, offset)

    sender_ids = {m.sender_id for m in messages}
    if sender_ids:
        result = await db.execute(select(User).where(User.id.in_(sender_ids)))
        users = {u.id: u for u in result.scalars().all()}
    else:
        users = {}

    return [_message_to_out(m, users.get(m.sender_id)) for m in messages]


@router.get("/pinned", response_model=List[MessageOut])
async def list_pinned_messages(
    chat_id: int = Query(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Закреплённые сообщения чата (для панели 📌 в шапке)."""
    await ensure_chat_member(db, current_user, chat_id)
    result = await db.execute(
        select(Message)
        .join(MessagePin, MessagePin.message_id == Message.id)
        .where(MessagePin.chat_id == chat_id, Message.deleted_at.is_(None))
        .order_by(MessagePin.pinned_at.desc())
    )
    messages = result.scalars().unique().all()

    sender_ids = {m.sender_id for m in messages}
    users = {}
    if sender_ids:
        r = await db.execute(select(User).where(User.id.in_(sender_ids)))
        users = {u.id: u for u in r.scalars().all()}
    return [_message_to_out(m, users.get(m.sender_id), is_pinned=True) for m in messages]


@router.get("/{message_id}", response_model=MessageOut)
async def get_message_endpoint(
    message_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Одно сообщение — для точечного обновления ленты без полной перерисовки."""
    result = await db.execute(
        select(Message)
        .where(Message.id == message_id)
        .options(selectinload(Message.sender))
    )
    message = result.scalar_one_or_none()
    if not message:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сообщение не найдено")
    if message.deleted_for_all:
        # Удалено для всех — бесследно: ни текста, ни плашки «удалено»
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сообщение не найдено")
    await ensure_chat_member(db, current_user, message.chat_id)
    pin_row = await db.execute(
        select(MessagePin.id).where(MessagePin.message_id == message_id)
    )
    return _message_to_out(message, message.sender, is_pinned=pin_row.scalar_one_or_none() is not None)


@router.post("/{message_id}/pin", status_code=status.HTTP_204_NO_CONTENT)
async def pin_message_endpoint(
    message_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сообщение не найдено")
    await ensure_chat_member(db, current_user, message.chat_id)
    await pin_message(db, message.chat_id, message_id, current_user.id)
    await broadcast_event(
        db,
        message.chat_id,
        "message_pinned",
        {
            "chat_id": message.chat_id,
            "message_id": message_id,
            "text": message.text or message.media_file_name or "Вложение",
        },
    )


@router.delete("/{message_id}/pin", status_code=status.HTTP_204_NO_CONTENT)
async def unpin_message_endpoint(
    message_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сообщение не найдено")
    await unpin_message(db, message.chat_id, message_id)
    await broadcast_event(
        db,
        message.chat_id,
        "message_unpinned",
        {"chat_id": message.chat_id, "message_id": message_id},
    )
