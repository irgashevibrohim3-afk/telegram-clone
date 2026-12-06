from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from app.database import get_db
from app.deps import get_current_user
from app.services.auth_service import (
    get_user_by_id,
    search_users,
)
from app.services.media_service import get_storage, validate_file, save_uploaded_file
from app.services.presence_service import set_online, set_offline, get_last_seen
from app.schemas.user import UserOut, UserUpdate, PasswordChange
from app.models.user import User

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/search")
async def search_users_endpoint(
    q: str,
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
    limit: int = 20,
    offset: int = 0,
):
    users = await search_users(db, q, current_user.id, limit=limit, offset=offset)
    return [
        {
            "id": u.id,
            "username": u.username,
            "first_name": u.first_name,
            "last_name": u.last_name,
            "avatar_url": u.avatar_url,
            "is_online": u.is_online,
        }
        for u in users
    ]


@router.get("/me", response_model=UserOut)
async def get_my_profile(current_user: UserOut = Depends(get_current_user)):
    return current_user


@router.patch("/me", response_model=UserOut)
async def update_my_profile(
    data: UserUpdate,
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(User).where(User.id == current_user.id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь не найден")

    if data.first_name is not None:
        user.first_name = data.first_name
    if data.last_name is not None:
        user.last_name = data.last_name
    if data.bio is not None:
        user.bio = data.bio
    if data.language is not None:
        user.language = data.language
    if data.theme is not None:
        user.theme = data.theme

    if data.username is not None:
        clean = data.username.strip().lstrip("@").strip()
        if clean and clean.lower() != (user.username or "").lower():
            exists = await db.execute(
                select(User).where(
                    func.lower(User.username) == clean.lower(),
                    User.id != user.id,
                )
            )
            if exists.scalar_one_or_none():
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Этот username уже занят",
                )
            user.username = clean

    await db.commit()
    await db.refresh(user)
    return user


@router.post("/me/password", status_code=status.HTTP_204_NO_CONTENT)
async def change_password(
    data: PasswordChange,
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    result = await db.execute(select(User).where(User.id == current_user.id))
    user = result.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь не найден")

    from app.security.password import verify_password, hash_password
    if not verify_password(data.old_password, user.password_hash):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Неверный старый пароль")

    user.password_hash = hash_password(data.new_password)
    await db.commit()


@router.post("/me/avatar", response_model=UserOut)
async def upload_avatar(
    file: UploadFile = File(...),
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    validate_file(file)

    ct = (file.content_type or "").split(";")[0].strip().lower()
    if ct not in {"image/jpeg", "image/png", "image/webp"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Аватар должен быть изображением (jpeg, png, webp)",
        )

    result = await save_uploaded_file(file)

    result_db = await db.execute(select(User).where(User.id == current_user.id))
    user = result_db.scalar_one_or_none()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Пользователь не найден")

    user.avatar_url = result["media_url"]
    await db.commit()
    await db.refresh(user)
    return user


@router.post("/me/online", status_code=status.HTTP_204_NO_CONTENT)
async def set_user_online(
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await set_online(db, current_user.id)


@router.post("/me/offline", status_code=status.HTTP_204_NO_CONTENT)
async def set_user_offline(
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await set_offline(db, current_user.id)


@router.get("/me/last-seen")
async def get_my_last_seen(
    current_user: UserOut = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    last_seen = await get_last_seen(db, current_user.id)
    return {"last_seen_at": last_seen}
