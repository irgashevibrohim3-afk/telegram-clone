from pydantic import BaseModel, EmailStr, Field
from typing import Optional
from datetime import datetime
from app.schemas.common import BaseSchema


class UserRegister(BaseSchema):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=6, max_length=128)
    email: Optional[EmailStr] = None
    phone: Optional[str] = None
    first_name: Optional[str] = Field(default=None, max_length=128)
    last_name: Optional[str] = Field(default=None, max_length=128)


class UserLogin(BaseSchema):
    username: str
    password: str


class UserOut(BaseSchema):
    id: int
    username: str
    email: Optional[str] = None
    phone: Optional[str] = None
    first_name: Optional[str] = None
    last_name: Optional[str] = None
    bio: Optional[str] = None
    avatar_url: Optional[str] = None
    is_online: bool
    last_seen_at: Optional[datetime] = None
    language: str
    theme: str
    created_at: datetime


class UserUpdate(BaseSchema):
    username: Optional[str] = Field(default=None, min_length=3, max_length=64)
    first_name: Optional[str] = Field(default=None, max_length=128)
    last_name: Optional[str] = Field(default=None, max_length=128)
    bio: Optional[str] = None
    language: Optional[str] = Field(default=None, max_length=8)
    theme: Optional[str] = Field(default=None, max_length=16)


class PasswordChange(BaseSchema):
    old_password: str
    new_password: str = Field(min_length=6, max_length=128)


class TokenOut(BaseSchema):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
