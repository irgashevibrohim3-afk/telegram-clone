from sqlalchemy import BigInteger, Text, DateTime, func
from sqlalchemy.orm import Mapped, mapped_column
from app.models.base import Base


class VapidKey(Base):
    """Единственная строка с парой ключей VAPID для Web Push.

    Ключи генерируются один раз при первом обращении и хранятся в БД,
    поэтому переживают редеплои и не светятся в репозитории. Одна строка
    с id=1 — вся «конфигурация» push-сервера.
    """

    __tablename__ = "vapid_keys"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    public_key: Mapped[str] = mapped_column(Text, nullable=False)
    private_key_pem: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[DateTime] = mapped_column(
        DateTime(timezone=True), server_default=func.current_timestamp(), nullable=False
    )
