from sqlalchemy import DateTime, func, ForeignKey, BigInteger
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.models.base import Base


class MessagePin(Base):
    __tablename__ = "message_pins"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True, nullable=False)
    message_id: Mapped[int] = mapped_column(ForeignKey("messages.id", ondelete="CASCADE"), nullable=False)
    pinned_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), server_default=func.current_timestamp(), nullable=False)
    pinned_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    chat: Mapped["Chat"] = relationship(back_populates="pins")
    message: Mapped["Message"] = relationship(back_populates="pins")

    def __repr__(self) -> str:
        return f"<Pin(chat_id={self.chat_id}, message_id={self.message_id})>"
