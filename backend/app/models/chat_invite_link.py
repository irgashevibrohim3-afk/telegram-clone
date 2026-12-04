from sqlalchemy import String, DateTime, func, ForeignKey, BigInteger, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.models.base import Base


class ChatInviteLink(Base):
    __tablename__ = "chat_invite_links"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True, nullable=False)
    invite_code: Mapped[str] = mapped_column(String(64), unique=True, index=True, nullable=False)
    creator_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    expires_at: Mapped[DateTime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    usage_limit: Mapped[int | None] = mapped_column(Integer, nullable=True)
    used_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    created_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), server_default=func.current_timestamp(), nullable=False)

    chat: Mapped["Chat"] = relationship(back_populates="invite_links")
    creator: Mapped["User"] = relationship(back_populates="invite_links")

    def __repr__(self) -> str:
        return f"<InviteLink(code={self.invite_code}, chat_id={self.chat_id})>"
