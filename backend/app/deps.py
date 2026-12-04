from typing import Optional
from fastapi import Depends, HTTPException, status, WebSocket
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError, jwt
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.database import async_session_maker, get_db
from app.models.user import User
from app.models.chat_member import ChatMember
from app.models.message import Message
from app.config import settings
from app.security.jwt import decode_access_token, decode_refresh_token


# OAuth2-схема для получения access токена из заголовка Authorization: Bearer <token>
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login", auto_error=False)


async def ensure_chat_member(
    db: AsyncSession, user: User, chat_id: int
) -> ChatMember:
    """
    Проверяет, что пользователь является участником чата.
    Возвращает запись ChatMember или бросает 403/404.
    """
    result = await db.execute(
        select(ChatMember).where(
            ChatMember.chat_id == chat_id,
            ChatMember.user_id == user.id,
        )
    )
    member = result.scalar_one_or_none()
    if not member:
        # Не раскрываем существование чата, если пользователь не участник
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Чат не найден или нет доступа",
        )
    return member


async def ensure_message_owner_or_member(
    db: AsyncSession, user: User, message: Message
) -> ChatMember:
    """
    Проверяет, что пользователь — автор сообщения ИЛИ участник чата сообщения.
    Возвращает запись ChatMember автора-проверяемого пользователя.
    """
    if message.sender_id == user.id:
        # Автор сообщения — проверяем участие в чате на всякий случай
        return await ensure_chat_member(db, user, message.chat_id)
    # Чужое сообщение: пользователь должен быть участником чата
    return await ensure_chat_member(db, user, message.chat_id)


async def get_current_user(
    token: Optional[str] = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db),
) -> User:
    """
    Получает текущего аутентифицированного пользователя по access JWT.
    Используется на обычных HTTP-эндпоинтах.
    """
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Необходима аутентификация",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(token)
        user_id: int = int(payload.get("sub"))
    except (JWTError, ValueError, TypeError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Неверный или истёкший токен",
            headers={"WWW-Authenticate": "Bearer"},
        )

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Пользователь не найден или деактивирован",
        )
    return user


async def get_current_user_ws(
    websocket: WebSocket,
    token: Optional[str] = None,
    db: AsyncSession = Depends(get_db),
) -> User:
    """
    Получает текущего пользователя для WebSocket.
    Токен передаётся в query-параметре ?token=...
    """
    if not token:
        await websocket.close(code=4001, reason="Токен не передан")
        raise HTTPException(status_code=4001, detail="Токен не передан")

    try:
        payload = decode_access_token(token)
        user_id: int = int(payload.get("sub"))
    except (JWTError, ValueError, TypeError):
        await websocket.close(code=4002, reason="Неверный токен")
        raise HTTPException(status_code=4002, detail="Неверный токен")

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        await websocket.close(code=4003, reason="Пользователь не найден")
        raise HTTPException(status_code=4003, detail="Пользователь не найден")

    return user
