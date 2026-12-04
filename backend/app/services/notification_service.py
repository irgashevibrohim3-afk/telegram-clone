from typing import List
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.push_subscription import PushSubscription


async def save_subscription(
    db: AsyncSession,
    user_id: int,
    endpoint: str,
    p256dh: str,
    auth: str,
) -> None:
    """Сохраняет Web Push подписку пользователя."""
    exists = await db.execute(
        select(PushSubscription).where(
            PushSubscription.user_id == user_id,
            PushSubscription.endpoint == endpoint,
        )
    )
    if exists.scalar_one_or_none():
        return

    sub = PushSubscription(
        user_id=user_id,
        endpoint=endpoint,
        p256dh=p256dh,
        auth=auth,
    )
    db.add(sub)
    await db.commit()


async def remove_subscription(
    db: AsyncSession,
    user_id: int,
    endpoint: str,
) -> None:
    await db.execute(
        PushSubscription.__table__.delete().where(
            PushSubscription.user_id == user_id,
            PushSubscription.endpoint == endpoint,
        )
    )
    await db.commit()


async def get_user_subscriptions(
    db: AsyncSession,
    user_id: int,
) -> List[PushSubscription]:
    result = await db.execute(
        select(PushSubscription).where(PushSubscription.user_id == user_id)
    )
    return result.scalars().all()
