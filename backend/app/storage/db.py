from typing import Optional

from app.storage.base import Storage
from app.database import async_session_maker
from app.models.media_file import MediaFile


class DbStorage(Storage):
    """Хранилище файлов в PostgreSQL (таблица media_files).

    URL файла: /media/file/<id> — отдаётся роутером media.py из базы,
    поэтому не зависит от эфемерного диска контейнера.
    """

    def get_url(self, file_name: str) -> str:
        # URL строится в upload() по id строки; метод нужен только
        # потому, что он абстрактный в базовом Storage.
        return f"/media/file/{file_name}"

    async def upload(self, file_name: str, content: bytes, content_type: str) -> str:
        async with async_session_maker() as db:
            row = MediaFile(
                file_name=file_name,
                content_type=content_type,
                size=len(content),
                data=content,
            )
            db.add(row)
            await db.commit()
            await db.refresh(row)
            return f"/media/file/{row.id}"

    async def download(self, file_name: str) -> Optional[bytes]:
        # Совместимость с интерфейсом Storage: по имени файла не ищем,
        # отдача идёт по id через эндпоинт /media/file/{id}.
        return None

    async def delete(self, file_name: str) -> bool:
        return False
