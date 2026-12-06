from sqlalchemy import String, BigInteger, LargeBinary, DateTime, func
from sqlalchemy.orm import Mapped, mapped_column
from app.models.base import Base


class MediaFile(Base):
    """Файл (фото/видео/голосовое/аватар), хранимый прямо в PostgreSQL.

    На бесплатном Render локальный диск контейнера сбрасывается при каждом
    деплое — файлы, сохранённые туда, пропадают и у получателя остаётся
    битая картинка. Байты в базе переживают любые редеплои.
    """

    __tablename__ = "media_files"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str | None] = mapped_column(String(128), nullable=True)
    size: Mapped[int] = mapped_column(BigInteger, default=0, nullable=False)
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[DateTime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp(), nullable=False
    )
