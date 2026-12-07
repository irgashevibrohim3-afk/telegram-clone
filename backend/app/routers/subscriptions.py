from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from pydantic import BaseModel

from app.database import get_db
from app.deps import get_current_user
from app.models.user import User
from app.services.notification_service import save_subscription, remove_subscription, get_user_subscriptions

router = APIRouter(prefix="/subscriptions", tags=["subscriptions"])


class PushSubscriptionIn(BaseModel):
    endpoint: str
    p256dh: str
    auth: str


@router.get("/vapid-public")
async def vapid_public_key(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Публичный ключ VAPID для подписки браузера на push (приватный — в БД)."""
    from app.services.push_service import get_or_create_vapid

    public_key, _ = await get_or_create_vapid(db)
    return {"public_key": public_key}


@router.post("", status_code=status.HTTP_204_NO_CONTENT)
async def save_push_subscription(
    data: PushSubscriptionIn,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await save_subscription(db, current_user.id, data.endpoint, data.p256dh, data.auth)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def remove_push_subscription(
    data: PushSubscriptionIn,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await remove_subscription(db, current_user.id, data.endpoint)


@router.get("", response_model=list[dict])
async def list_subscriptions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    subs = await get_user_subscriptions(db, current_user.id)
    return [{"endpoint": s.endpoint} for s in subs]
