from datetime import datetime, timedelta, timezone
from typing import Optional, List
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.user import User
from app.models.session import UserSession
from app.schemas.user import UserRegister, UserOut, TokenOut
from app.security.password import hash_password, verify_password
from app.security.jwt import (
    create_access_token,
    create_refresh_token,
    decode_access_token,
    decode_refresh_token,
)
from app.config import settings


async def register_user(db: AsyncSession, data: UserRegister) -> User:
    """Регистрация нового пользователя."""
    result = await db.execute(select(User).where(User.username == data.username))
    if result.scalar_one_or_none():
        raise ValueError("Пользователь с таким username уже существует")

    if data.email:
        result = await db.execute(select(User).where(User.email == data.email))
        if result.scalar_one_or_none():
            raise ValueError("Email уже занят")

    if data.phone:
        result = await db.execute(select(User).where(User.phone == data.phone))
        if result.scalar_one_or_none():
            raise ValueError("Телефон уже занят")

    user = User(
        username=data.username,
        email=data.email,
        phone=data.phone,
        password_hash=hash_password(data.password),
        first_name=data.first_name,
        last_name=data.last_name,
        language="ru",
        theme="system",
        is_active=True,
        is_online=False,
    )
    db.add(user)
    await db.commit()
    await db.refresh(user)
    return user


async def authenticate_user(db: AsyncSession, username: str, password: str) -> Optional[User]:
    """Проверяет логин и пароль. Возвращает пользователя или None."""
    result = await db.execute(select(User).where(User.username == username))
    user = result.scalar_one_or_none()
    if not user:
        return None
    if not verify_password(password, user.password_hash):
        return None
    return user


async def create_tokens_for_user(
    db: AsyncSession,
    user: User,
    device_name: Optional[str] = None,
    device_type: Optional[str] = None,
    ip: Optional[str] = None,
    user_agent: Optional[str] = None,
) -> TokenOut:
    """Создаёт access + refresh пару токенов и записывает сессию в БД."""
    access_token = create_access_token(data={"sub": str(user.id)})
    refresh_token = create_refresh_token(data={"sub": str(user.id)})

    refresh_token_hash = hash_password(refresh_token)

    session = UserSession(
        user_id=user.id,
        device_name=device_name,
        device_type=device_type,
        ip=ip,
        user_agent=user_agent,
        refresh_token_hash=refresh_token_hash,
        expires_at=datetime.now(timezone.utc)
        + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
        is_revoked=False,
        last_active_at=datetime.now(timezone.utc),
    )
    db.add(session)

    # Онлайнность ставит только живое WebSocket-подключение (main.py):
    # сам факт входа по REST ещё не означает, что человек сейчас в сети.
    user.last_seen_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(user)

    return TokenOut(access_token=access_token, refresh_token=refresh_token, token_type="bearer")


async def refresh_access_token(db: AsyncSession, refresh_token: str) -> TokenOut:
    """Обновляет access-токен по валидному refresh-токену."""
    try:
        payload = decode_refresh_token(refresh_token)
        user_id: int = int(payload.get("sub"))
    except Exception:
        raise ValueError("Невалидный refresh-токен")

    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user or not user.is_active:
        raise ValueError("Пользователь не найден или деактивирован")

    result = await db.execute(
        select(UserSession).where(
            UserSession.user_id == user_id,
            UserSession.is_revoked == False,
        )
    )
    sessions = result.scalars().all()

    valid_session = None
    for session in sessions:
        if verify_password(refresh_token, session.refresh_token_hash):
            valid_session = session
            break

    if not valid_session:
        raise ValueError("Сессия не найдена или отозвана")

    if valid_session.expires_at < datetime.now(timezone.utc):
        raise ValueError("Refresh-токен истёк")

    valid_session.last_active_at = datetime.now(timezone.utc)
    db.add(valid_session)

    new_access = create_access_token(data={"sub": str(user.id)})
    new_refresh = create_refresh_token(data={"sub": str(user.id)})
    valid_session.refresh_token_hash = hash_password(new_refresh)
    valid_session.expires_at = datetime.now(timezone.utc) + timedelta(
        days=settings.REFRESH_TOKEN_EXPIRE_DAYS
    )

    await db.commit()

    return TokenOut(access_token=new_access, refresh_token=new_refresh, token_type="bearer")


async def get_user_sessions(db: AsyncSession, user_id: int) -> List[UserSession]:
    """Список активных сессий пользователя."""
    result = await db.execute(
        select(UserSession).where(
            UserSession.user_id == user_id,
            UserSession.is_revoked == False,
        ).order_by(UserSession.last_active_at.desc())
    )
    return result.scalars().all()


async def revoke_session(db: AsyncSession, user_id: int, session_id: int) -> bool:
    """Отозвать одну сессию (выход с одного устройства)."""
    result = await db.execute(
        select(UserSession).where(
            UserSession.id == session_id,
            UserSession.user_id == user_id,
        )
    )
    session = result.scalar_one_or_none()
    if not session:
        return False
    session.is_revoked = True
    await db.commit()
    return True


async def revoke_all_sessions_except_current(
    db: AsyncSession, user_id: int, current_session_id: Optional[int] = None
) -> int:
    """Выход со всех устройств (кроме текущей сессии, если передана)."""
    query = select(UserSession).where(
        UserSession.user_id == user_id,
        UserSession.is_revoked == False,
    )
    if current_session_id:
        query = query.where(UserSession.id != current_session_id)

    result = await db.execute(query)
    sessions = result.scalars().all()

    count = 0
    for session in sessions:
        session.is_revoked = True
        count += 1

    if count > 0:
        await db.commit()
    return count


async def get_user_by_id(db: AsyncSession, user_id: int) -> Optional[User]:
    result = await db.execute(select(User).where(User.id == user_id))
    return result.scalar_one_or_none()


async def get_user_by_username(db: AsyncSession, username: str) -> Optional[User]:
    result = await db.execute(select(User).where(User.username == username))
    return result.scalar_one_or_none()


async def search_users(
    db: AsyncSession,
    query: str,
    current_user_id: int,
    limit: int = 20,
    offset: int = 0,
) -> List[User]:
    """Поиск пользователей по username, имени или фамилии."""
    # Пользователи вводят username с «@» (как в Telegram) — отрезаем знак,
    # иначе поиск ищет буквально «@name» и ничего не находит.
    query = (query or "").strip().lstrip("@").strip()
    if not query:
        return []
    like = f"%{query}%"
    result = await db.execute(
        select(User)
        .where(
            User.id != current_user_id,
            User.is_active == True,
            (
                User.username.ilike(like)
                | User.first_name.ilike(like)
                | User.last_name.ilike(like)
            ),
        )
        .limit(limit)
        .offset(offset)
    )
    return result.scalars().all()
