from abc import ABC, abstractmethod
from typing import Optional


class Storage(ABC):
    @abstractmethod
    async def upload(self, file_name: str, content: bytes, content_type: str) -> str:
        ...

    @abstractmethod
    async def download(self, file_name: str) -> Optional[bytes]:
        ...

    @abstractmethod
    async def delete(self, file_name: str) -> bool:
        ...

    @abstractmethod
    def get_url(self, file_name: str) -> str:
        ...
