import base64
import json

from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.models.vapid_key import VapidKey
from app.services.notification_service import get_user_subscriptions, remove_subscription


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


async def get_or_create_vapid(db: AsyncSession) -> tuple[str, str]:
    """Публичный ключ (base64url) и приватный (PEM) — генерируем один раз."""
    result = await db.execute(select(VapidKey).where(VapidKey.id == 1))
    row = result.scalar_one_or_none()
    if row:
        return row.public_key, row.private_key_pem

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    private = ec.generate_private_key(ec.SECP256R1())
    public_raw = private.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    public_key = _b64url(public_raw)
    pem = private.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode("utf-8")

    db.add(VapidKey(id=1, public_key=public_key, private_key_pem=pem))
    await db.commit()
    return public_key, pem


async def send_push_to_user(
    db: AsyncSession, user_id: int, title: str, body: str, url: str = "/"
) -> None:
    """Отправляет push на все подписки пользователя. Ошибки не пробрасываем:
    push не должен ломать отправку самого сообщения."""
    try:
        _, private_pem = await get_or_create_vapid(db)
    except Exception:
        return

    subs = await get_user_subscriptions(db, user_id)
    if not subs:
        return

    from pywebpush import WebPushException, webpush

    payload = json.dumps(
        {"title": title, "body": body, "url": url, "icon": "/icon-192.png", "badge": "/icon-192.png"},
        ensure_ascii=False,
    )
    for sub in subs:
        try:
            webpush(
                subscription_info={
                    "endpoint": sub.endpoint,
                    "keys": {"p256dh": sub.p256dh, "auth": sub.auth},
                },
                data=payload,
                vapid_private_key=private_pem,
                vapid_claims={"sub": "mailto:tinsel@localhost"},
                timeout=10,
            )
        except WebPushException as e:
            # 410 Gone — подписка протухла, удаляем чтобы не долбить зря
            resp = getattr(e, "response", None)
            if resp is not None and getattr(resp, "status_code", None) == 410:
                try:
                    await remove_subscription(db, user_id, sub.endpoint)
                except Exception:
                    pass
        except Exception:
            pass
