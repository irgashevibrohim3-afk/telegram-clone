import os
from typing import Optional

import aiofiles
from app.storage.base import Storage


class LocalStorage(Storage):
    def __init__(self, base_dir: str = "/app/media"):
        self.base_dir = base_dir
        os.makedirs(self.base_dir, exist_ok=True)

    def _path(self, file_name: str) -> str:
        return os.path.join(self.base_dir, file_name)

    def get_url(self, file_name: str) -> str:
        return f"/media/{file_name}"

    async def upload(self, file_name: str, content: bytes, content_type: str) -> str:
        path = self._path(file_name)
        async with aiofiles.open(path, "wb") as f:
            await f.write(content)
        return self.get_url(file_name)

    async def download(self, file_name: str) -> Optional[bytes]:
        path = self._path(file_name)
        if not os.path.exists(path):
            return None
        async with aiofiles.open(path, "rb") as f:
            return await f.read()

    async def delete(self, file_name: str) -> bool:
        path = self._path(file_name)
        if os.path.exists(path):
            os.remove(path)
            return True
        return False
