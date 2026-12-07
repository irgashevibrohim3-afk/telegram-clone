from pydantic import BaseModel, Field, field_validator
from typing import Optional, List, Literal
from datetime import datetime
from app.schemas.common import BaseSchema

# Допустимые типы медиа (соответствует enum media_type_enum в БД)
MEDIA_TYPES = ("none", "photo", "video", "file", "voice", "sticker")


class MessageCreate(BaseSchema):
    chat_id: int
    text: Optional[str] = None
    reply_to_message_id: Optional[int] = None
    forward_from_message_id: Optional[int] = None
    media_type: str = "none"
    media_url: Optional[str] = None
    media_file_name: Optional[str] = None
    media_file_size: Optional[int] = None
    mime_type: Optional[str] = None
    duration: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    thumbnail_url: Optional[str] = None

    @field_validator("media_type", mode="before")
    @classmethod
    def normalize_media_type(cls, v: str) -> str:
        """Приводит legacy-значение 'text' к 'none' и валидирует тип."""
        if v in (None, "", "text"):
            return "none"
        if v not in MEDIA_TYPES:
            raise ValueError(f"Недопустимый media_type: {v}. Допустимы: {', '.join(MEDIA_TYPES)}")
        return v


class MessageOut(BaseSchema):
    id: int
    chat_id: int
    sender_id: int
    sender_username: Optional[str] = None
    sender_first_name: Optional[str] = None
    sender_last_name: Optional[str] = None
    sender_avatar_url: Optional[str] = None
    reply_to_message_id: Optional[int] = None
    forward_from_message_id: Optional[int] = None
    forward_from_chat_id: Optional[int] = None
    text: Optional[str] = None
    text_html: Optional[str] = None
    media_type: str
    media_url: Optional[str] = None
    media_file_name: Optional[str] = None
    media_file_size: Optional[int] = None
    mime_type: Optional[str] = None
    duration: Optional[int] = None
    width: Optional[int] = None
    height: Optional[int] = None
    thumbnail_url: Optional[str] = None
    edited_at: Optional[datetime] = None
    deleted_at: Optional[datetime] = None
    deleted_for_all: bool = False
    created_at: datetime
    reactions: List[dict] = []
    read_count: int = 0
    is_pinned: bool = False


class MessageUpdate(BaseSchema):
    text: str = Field(min_length=1, max_length=4096)


class MessageReactionCreate(BaseSchema):
    message_id: int
    emoji: str = Field(min_length=1, max_length=16)


class MessageSearch(BaseSchema):
    chat_id: Optional[int] = None
    query: str = Field(min_length=1, max_length=256)
    limit: int = Field(default=50, le=100)
    offset: int = Field(default=0, ge=0)


class PaginatedMessages(BaseSchema):
    items: List[MessageOut]
    total: int
    has_more: bool
