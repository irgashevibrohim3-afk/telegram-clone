from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from app.database import get_db
from app.deps import get_current_user
from app.services.media_service import validate_file, save_uploaded_file
from app.models.user import User
from app.models.media_file import MediaFile

router = APIRouter(prefix="/media", tags=["media"])


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_file(
    file: UploadFile = File(...),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        validate_file(file)
        result = await save_uploaded_file(file)
    except ValueError as e:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(e))
    return result


@router.get("/file/{file_id}", include_in_schema=False)
async def download_file(file_id: int, db: AsyncSession = Depends(get_db)):
    """Отдаёт файл из базы (DbStorage). Роут зарегистрирован ДО StaticFiles
    mount /media, поэтому перехватывает запрос раньше статики."""
    result = await db.execute(select(MediaFile).where(MediaFile.id == file_id))
    row = result.scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Файл не найден")
    return Response(
        content=row.data,
        media_type=row.content_type or "application/octet-stream",
        headers={
            "Content-Disposition": f'inline; filename="{row.file_name}"',
            "Cache-Control": "public, max-age=31536000, immutable",
        },
    )
