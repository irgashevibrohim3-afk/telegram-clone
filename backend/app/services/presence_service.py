from typing import Optional
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from datetime import datetime, timezone

from app.models.user import User


async def set_online(db: AsyncSession, user_id: int) -> None:
    """Помечает пользователя онлайн."""
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user:
        user.is_online = True
        user.last_seen_at = datetime.now(timezone.utc)
        await db.commit()


async def set_offline(db: AsyncSession, user_id: int) -> None:
    """Помечает пользователя оффлайн."""
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if user:
        user.is_online = False
        user.last_seen_at = datetime.now(timezone.utc)
        await db.commit()


async def get_last_seen(db: AsyncSession, user_id: int) -> Optional[datetime]:
    result = await db.execute(select(User.last_seen_at).where(User.id == user_id))
    return result.scalar_one_or_none()
