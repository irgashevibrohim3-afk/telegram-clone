from pydantic import BaseModel, Field
from typing import Optional, List
from datetime import datetime
from app.schemas.common import BaseSchema


class ChatCreate(BaseSchema):
    type: str = Field(pattern="^(private|group|channel)$")
    title: Optional[str] = Field(default=None, max_length=255)
    description: Optional[str] = None
    participant_ids: Optional[List[int]] = None


class ChatOut(BaseSchema):
    id: int
    type: str
    title: Optional[str] = None
    description: Optional[str] = None
    photo_url: Optional[str] = None
    creator_id: Optional[int] = None
    is_archived: bool = False
    is_muted: bool = False
    pinned: bool = False
    unread_count: int = 0
    last_message_id: Optional[int] = None
    last_message_preview: Optional[str] = None
    last_message_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime


class ChatMemberOut(BaseSchema):
    id: int
    user_id: int
    username: str
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    avatar_url: Optional[str] = None
    role: str
    is_muted: bool
    joined_at: datetime


class ChatUpdate(BaseSchema):
    title: Optional[str] = Field(default=None, max_length=255)
    description: Optional[str] = None
    is_archived: Optional[bool] = None
    is_muted: Optional[bool] = None
    pinned: Optional[bool] = None


class InviteLinkCreate(BaseSchema):
    chat_id: int
    expires_at: Optional[datetime] = None
    usage_limit: Optional[int] = None


class InviteLinkOut(BaseSchema):
    id: int
    invite_code: str
    chat_id: int
    expires_at: Optional[datetime] = None
    usage_limit: Optional[int] = None
    used_count: int
    created_at: datetime
