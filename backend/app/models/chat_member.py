from sqlalchemy import String, Text, Boolean, DateTime, Enum, func, ForeignKey, BigInteger, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship
from app.models.base import Base


class ChatMember(Base):
    __tablename__ = "chat_members"
    __table_args__ = (
        UniqueConstraint("chat_id", "user_id", name="uq_chat_members_chat_user"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    chat_id: Mapped[int] = mapped_column(ForeignKey("chats.id", ondelete="CASCADE"), index=True, nullable=False)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False)
    role: Mapped[str] = mapped_column(Enum("owner", "admin", "member", name="member_role_enum"), default="member", nullable=False)
    joined_at: Mapped[DateTime] = mapped_column(DateTime(timezone=True), server_default=func.current_timestamp(), nullable=False)
    is_muted: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    muted_until: Mapped[DateTime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_read_message_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    draft_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    draft_updated_at: Mapped[DateTime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    # Связи
    chat: Mapped["Chat"] = relationship(back_populates="members")
    user: Mapped["User"] = relationship(back_populates="chat_members")

    def __repr__(self) -> str:
        return f"<ChatMember(chat_id={self.chat_id}, user_id={self.user_id}, role={self.role})>"
