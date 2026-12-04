from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from typing import List

from app.database import get_db
from app.deps import get_current_user
from app.models.user import User
from app.services.auth_service import (
    get_user_sessions,
    revoke_session,
    revoke_all_sessions_except_current,
)

router = APIRouter(prefix="/sessions", tags=["sessions"])


@router.get("", response_model=List[dict])
async def list_sessions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    sessions = await get_user_sessions(db, current_user.id)
    return [
        {
            "id": s.id,
            "device_name": s.device_name,
            "device_type": s.device_type,
            "ip": s.ip,
            "is_revoked": s.is_revoked,
            "created_at": s.created_at,
            "last_active_at": s.last_active_at,
            "expires_at": s.expires_at,
        }
        for s in sessions
    ]


@router.delete("/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_one_session(
    session_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    ok = await revoke_session(db, current_user.id, session_id)
    if not ok:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Сессия не найдена")


@router.delete("/all", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_all_sessions(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await revoke_all_sessions_except_current(db, current_user.id)
