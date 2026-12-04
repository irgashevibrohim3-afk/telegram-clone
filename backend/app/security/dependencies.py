from fastapi import HTTPException, status, WebSocket
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.user import User
from app.models.chat import Chat
from app.models.chat_member import ChatMember
from app.models.message import Message


async def ensure_chat_member(
    db: AsyncSession,
    user: User,
    chat_id: int,
) -> ChatMember:
    """
    Проверяет, что пользователь является участником чата.
    Вызывает HTTP 403, если доступа нет.
    """
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == user.id,
        )
    )
    member = result.scalar_one_or_none()
    if not member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Нет доступа к этому чату",
        )
    return member


async def ensure_message_owner_or_member(
    db: AsyncSession,
    user: User,
    message_id: int,
) -> Message:
    """
    Проверяет, что пользователь может редактировать/удалять сообщение
    (является отправителем или участником чата).
    """
    result = await db.execute(select(Message).where(Message.id == message_id))
    message = result.scalar_one_or_none()
    if not message:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Сообщение не найдено",
        )
    if message.sender_id != user.id:
        result = await db.execute(
            select(ChatMember).where(
                ChatMember.chat_id == message.chat_id,
                ChatMember.user_id == user.id,
            )
        )
        member = result.scalar_one_or_none()
        if not member:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Нет прав на это сообщение",
            )
    return message
