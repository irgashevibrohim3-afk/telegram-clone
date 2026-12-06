import os
import uuid
from typing import Optional
from fastapi import UploadFile
from app.storage.base import Storage
from app.storage.local import LocalStorage
from app.storage.s3 import S3Storage
from app.config import settings


def get_storage() -> Storage:
    """Фабрика хранилища в зависимости от STORAGE_BACKEND."""
    backend = settings.STORAGE_BACKEND.lower()
    if backend in ("db", "database", "postgres"):
        from app.storage.db import DbStorage

        return DbStorage()
    if backend == "r2" or backend == "s3":
        return S3Storage()
    return LocalStorage(base_dir=settings.LOCAL_MEDIA_DIR)


ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
ALLOWED_VIDEO_TYPES = {"video/mp4", "video/webm", "video/ogg"}
ALLOWED_AUDIO_TYPES = {"audio/ogg", "audio/mpeg", "audio/wav", "audio/mp4", "audio/webm", "audio/x-m4a"}
ALLOWED_FILE_TYPES = ALLOWED_IMAGE_TYPES | ALLOWED_VIDEO_TYPES | ALLOWED_AUDIO_TYPES | {
    "application/pdf",
    "application/zip",
    "text/plain",
}

MAX_FILE_SIZE = 100 * 1024 * 1024  # 100 МБ


def _base_mime(content_type: Optional[str]) -> str:
    """Браузеровый MediaRecorder присылает тип с параметрами кодеков:
    'video/webm; codecs=vp9,opus'. Проверять и хранить нужно голый
    базовый тип, иначе загрузка отвергается как «неподдерживаемый тип»."""
    return (content_type or "").split(";")[0].strip().lower()


def validate_file(file: UploadFile) -> None:
    """Проверка типа и размера файла."""
    ct = _base_mime(file.content_type)
    if ct and ct not in ALLOWED_FILE_TYPES:
        raise ValueError(f"Неподдерживаемый тип файла: {file.content_type}")


async def save_uploaded_file(file: UploadFile) -> dict:
    """Сохраняет загруженный файл в хранилище."""
    storage = get_storage()

    ext = os.path.splitext(file.filename or "file")[1]
    file_name = f"{uuid.uuid4().hex}{ext}"

    content = await file.read()
    size = len(content)

    if size > MAX_FILE_SIZE:
        raise ValueError(f"Файл слишком большой: {size} байт (макс {MAX_FILE_SIZE})")

    base_mime = _base_mime(file.content_type) or "application/octet-stream"
    url = await storage.upload(file_name, content, base_mime)

    return {
        "media_url": url,
        "media_file_name": file.filename or file_name,
        "media_file_size": size,
        "mime_type": base_mime,
    }
