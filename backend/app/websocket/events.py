"""
События WebSocket.
"""

EVENT_JOIN_CHAT = "join_chat"
EVENT_LEAVE_CHAT = "leave_chat"
EVENT_SEND_MESSAGE = "send_message"
EVENT_EDIT_MESSAGE = "edit_message"
EVENT_DELETE_MESSAGE = "delete_message"
EVENT_TYPING = "typing"
EVENT_READ_MESSAGE = "read_message"
EVENT_ADD_REACTION = "add_reaction"
EVENT_PING = "ping"

EVENT_NEW_MESSAGE = "new_message"
EVENT_MESSAGE_EDITED = "message_edited"
EVENT_MESSAGE_DELETED = "message_deleted"
EVENT_USER_TYPING = "user_typing"
EVENT_USER_ONLINE = "user_online"
EVENT_USER_OFFLINE = "user_offline"
EVENT_MESSAGE_READ = "message_read"
EVENT_REACTION_ADDED = "reaction_added"
EVENT_ERROR = "error"


def make_event(event_type: str, payload: dict) -> dict:
    from datetime import datetime, timezone
    return {
        "type": event_type,
        "payload": payload,
        "ts": datetime.now(timezone.utc).isoformat(),
    }
