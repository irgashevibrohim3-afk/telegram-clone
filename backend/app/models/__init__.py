# Все модели SQLAlchemy импортируются здесь, чтобы Alembic видел target_metadata
from app.models.base import Base
from app.models.user import User
from app.models.session import UserSession
from app.models.chat import Chat
from app.models.chat_member import ChatMember
from app.models.chat_invite_link import ChatInviteLink
from app.models.message import Message
from app.models.message_reaction import MessageReaction
from app.models.message_read import MessageRead
from app.models.message_pin import MessagePin
from app.models.push_subscription import PushSubscription
from app.models.media_file import MediaFile
from app.models.message_deletion import MessageDeletion
from app.models.vapid_key import VapidKey

__all__ = [
    "Base",
    "User",
    "UserSession",
    "Chat",
    "ChatMember",
    "ChatInviteLink",
    "Message",
    "MessageReaction",
    "MessageRead",
    "MessagePin",
    "PushSubscription",
    "MediaFile",
    "MessageDeletion",
    "VapidKey",
]
