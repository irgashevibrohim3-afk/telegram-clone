import json
from typing import Dict, Set, Optional
from fastapi import WebSocket

from app.config import settings


class ConnectionManager:
    def __init__(self) -> None:
        self.active_connections: Dict[int, Set[WebSocket]] = {}
        self.chat_connections: Dict[int, Set[WebSocket]] = {}

    async def connect(self, websocket: WebSocket, user_id: int) -> None:
        # websocket.accept() уже вызван в эндпоинте /ws — здесь только регистрация,
        # иначе повторный accept роняет соединение (RuntimeError в ASGI)
        self.active_connections.setdefault(user_id, set()).add(websocket)

    def disconnect(self, websocket: WebSocket, user_id: int) -> None:
        conns = self.active_connections.get(user_id)
        if conns:
            conns.discard(websocket)
            if not conns:
                self.active_connections.pop(user_id, None)

        for chat_id, conns in list(self.chat_connections.items()):
            conns.discard(websocket)
            if not conns:
                self.chat_connections.pop(chat_id, None)

    def join_chat(self, websocket: WebSocket, chat_id: int) -> None:
        self.chat_connections.setdefault(chat_id, set()).add(websocket)

    def leave_chat(self, websocket: WebSocket, chat_id: int) -> None:
        conns = self.chat_connections.get(chat_id)
        if conns:
            conns.discard(websocket)
            if not conns:
                self.chat_connections.pop(chat_id, None)

    async def send_personal_message(self, message: dict, user_id: int) -> None:
        conns = self.active_connections.get(user_id, set())
        dead = []
        for conn in conns:
            try:
                await conn.send_text(json.dumps(message, ensure_ascii=False))
            except Exception:
                dead.append(conn)
        for conn in dead:
            conns.discard(conn)

    async def broadcast_to_chat(
        self,
        message: dict,
        chat_id: int,
        exclude: Optional[WebSocket] = None,
    ) -> None:
        conns = self.chat_connections.get(chat_id, set())
        dead = []
        for conn in conns:
            if conn == exclude:
                continue
            try:
                await conn.send_text(json.dumps(message, ensure_ascii=False))
            except Exception:
                dead.append(conn)
        for conn in dead:
            conns.discard(conn)

    async def broadcast_to_all(self, message: dict) -> None:
        for user_id, conns in self.active_connections.items():
            dead = []
            for conn in conns:
                try:
                    await conn.send_text(json.dumps(message, ensure_ascii=False))
                except Exception:
                    dead.append(conn)
            for conn in dead:
                conns.discard(conn)


manager = ConnectionManager()
