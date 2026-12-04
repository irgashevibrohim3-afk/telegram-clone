from pydantic import BaseModel, ConfigDict
from datetime import datetime
from typing import Optional


class BaseSchema(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class MessageType(str):
    TEXT = "text"
    PHOTO = "photo"
    VIDEO = "video"
    FILE = "file"
    VOICE = "voice"
    STICKER = "sticker"


class ChatType(str):
    PRIVATE = "private"
    GROUP = "group"
    CHANNEL = "channel"


class MemberRole(str):
    OWNER = "owner"
    ADMIN = "admin"
    MEMBER = "member"
