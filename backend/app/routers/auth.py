from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.deps import get_current_user
from app.services.auth_service import (
    register_user,
    authenticate_user,
    create_tokens_for_user,
    refresh_access_token,
)
from app.schemas.user import UserRegister, UserOut, TokenOut
from app.schemas.token import TokenRefresh

router = APIRouter(prefix="/auth", tags=["auth"])


@router.post("/register", response_model=TokenOut, status_code=status.HTTP_201_CREATED)
async def register(
    data: UserRegister,
    db: AsyncSession = Depends(get_db),
    request: Request = None,
):
    try:
        user = await register_user(db, data)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))

    tokens = await create_tokens_for_user(
        db,
        user,
        device_name=request.client.host if request.client else "unknown",
        device_type="web",
        ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    return tokens


@router.post("/login", response_model=TokenOut)
async def login(
    data: UserRegister,
    db: AsyncSession = Depends(get_db),
    request: Request = None,
):
    user = await authenticate_user(db, data.username, data.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Неверный username или пароль",
        )

    tokens = await create_tokens_for_user(
        db,
        user,
        device_name=request.client.host if request.client else "unknown",
        device_type="web",
        ip=request.client.host if request.client else None,
        user_agent=request.headers.get("user-agent"),
    )
    return tokens


@router.post("/refresh", response_model=TokenOut)
async def refresh(
    data: TokenRefresh,
    db: AsyncSession = Depends(get_db),
):
    try:
        tokens = await refresh_access_token(db, data.refresh_token)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(e))
    return tokens


@router.get("/me", response_model=UserOut)
async def get_me(current_user: UserOut = Depends(get_current_user)):
    return current_user
