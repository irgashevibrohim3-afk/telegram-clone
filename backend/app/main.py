import asyncio
from contextlib import asynccontextmanager
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Depends, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import os

from app.config import settings
from app.database import engine, init_db
from app.deps import get_current_user_ws
from app.websocket.manager import manager
from app.websocket.events import make_event, EVENT_ERROR

from app.routers import auth, users, chats, messages, media, sessions, subscriptions, health


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    yield
    await engine.dispose()


app = FastAPI(
    title=settings.APP_NAME,
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS_LIST,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Статика всегда перепроверяется с сервером (ETag/304).
# Без этого браузер держит старые JS/CSS до недели и правки
# на сервере не доходят до пользователя (а Service Worker — ещё дольше).
_NO_CACHE_SUFFIXES = (".js", ".css", ".html", ".json", ".webmanifest")
_NO_CACHE_PATHS = {"/", "/index.html", "/sw.js", "/manifest.json", "/update"}


@app.middleware("http")
async def disable_static_cache(request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path in _NO_CACHE_PATHS or path.endswith(_NO_CACHE_SUFFIXES):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
        response.headers["Pragma"] = "no-cache"
        response.headers["Expires"] = "0"
    return response

os.makedirs(settings.LOCAL_MEDIA_DIR, exist_ok=True)

app.include_router(health.router)
app.include_router(auth.router)
app.include_router(users.router)
app.include_router(chats.router)
app.include_router(messages.router)
app.include_router(media.router)
app.include_router(sessions.router)
app.include_router(subscriptions.router)

# Mount статики ПОСЛЕ роутеров: иначе StaticFiles перехватывает POST /media/upload
app.mount("/media", StaticFiles(directory=settings.LOCAL_MEDIA_DIR), name="media")


async def _set_presence(user_id: int, online: bool) -> None:
    """Ставит is_online/last_seen_at в БД и рассылает user_status всем
    подключённым пользователям (масштаб маленький — всем, кроме себя)."""
    try:
        from app.database import async_session_maker
        from app.services.presence_service import set_online, set_offline

        async with async_session_maker() as db:
            if online:
                await set_online(db, user_id)
            else:
                await set_offline(db, user_id)
    except Exception:
        pass
    for other_id in list(manager.active_connections.keys()):
        if other_id == user_id:
            continue
        await manager.send_personal_message(
            {"type": "user_status", "payload": {"user_id": user_id, "is_online": online}},
            other_id,
        )


@app.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
):
    # Принимаем соединение в любом случае — без токена тоже пускаем,
    # просто без персональных уведомлений (чтобы на Render не было 500)
    await websocket.accept()

    token = websocket.query_params.get("token")
    user = None
    if token:
        try:
            user = await get_current_user_ws(websocket, token)
        except Exception:
            user = None
    if user:
        await manager.connect(websocket, user.id)
        await _set_presence(user.id, True)

    try:
        while True:
            import json
            try:
                data = await asyncio.wait_for(websocket.receive_text(), timeout=25)
            except asyncio.TimeoutError:
                # Серверный пинг: держит соединение через прокси, даже если
                # таймеры браузера задушены в фоновой вкладке (Safari).
                await websocket.send_text(json.dumps(make_event("ping", {}), ensure_ascii=False))
                continue
            try:
                msg = json.loads(data)
            except json.JSONDecodeError:
                await websocket.send_text(json.dumps(make_event(EVENT_ERROR, {"message": "Неверный JSON"})))
                continue

            event_type = msg.get("type")
            payload = msg.get("payload", {})

            if event_type == "join_chat":
                chat_id = payload.get("chat_id")
                if chat_id:
                    manager.join_chat(websocket, chat_id)
                    await websocket.send_text(json.dumps(
                        make_event("joined_chat", {"chat_id": chat_id}), ensure_ascii=False
                    ))

            elif event_type == "leave_chat":
                chat_id = payload.get("chat_id")
                if chat_id:
                    manager.leave_chat(websocket, chat_id)

            elif event_type == "typing":
                chat_id = payload.get("chat_id")
                if chat_id:
                    members = []
                    try:
                        from app.services.chat_service import get_chat_members
                        from app.database import async_session_maker as _asm
                        async with _asm() as _db:
                            members = await get_chat_members(_db, chat_id)
                        for m in members:
                            if m.user_id != (user.id if user else None):
                                await manager.send_personal_message(
                                    {
                                        "type": "user_typing",
                                        "payload": {
                                            "chat_id": chat_id,
                                            "user_id": user.id if user else None,
                                        },
                                    },
                                    m.user_id,
                                )
                    except Exception:
                        pass

            elif event_type in ("call_offer", "call_answer", "call_ice", "call_hangup"):
                # Сигналинг звонков: пересылаем SDP/ICE всем остальным
                # участникам чата (WebRTC-пир получает только собеседник).
                chat_id = payload.get("chat_id")
                if chat_id and user:
                    try:
                        from app.services.chat_service import get_chat_members
                        from app.database import async_session_maker as _asm

                        async with _asm() as _db:
                            _members = await get_chat_members(_db, chat_id)
                        _fwd = dict(payload)
                        _fwd["from_user_id"] = user.id
                        _fwd["from_name"] = user.first_name or user.username
                        for _m in _members:
                            if _m.user_id != user.id:
                                await manager.send_personal_message(
                                    {"type": event_type, "payload": _fwd},
                                    _m.user_id,
                                )
                    except Exception:
                        pass

            elif event_type == "send_message":
                # Сообщение уже сохранено через REST — через WS это лишь сигнал
                # для других клиентов (broadcast выполняет REST-эндпоинт).
                pass

            elif event_type == "ping":
                await websocket.send_text(json.dumps(
                    make_event("pong", {}), ensure_ascii=False
                ))

            else:
                await websocket.send_text(json.dumps(
                    make_event(EVENT_ERROR, {"message": f"Неизвестное событие: {event_type}"}),
                    ensure_ascii=False
                ))

    except WebSocketDisconnect:
        if user:
            manager.disconnect(websocket, user.id)
            if not manager.active_connections.get(user.id):
                await _set_presence(user.id, False)
    except Exception:
        if user:
            manager.disconnect(websocket, user.id)
            if not manager.active_connections.get(user.id):
                await _set_presence(user.id, False)


# ===== Фронтенд (самое последнее место в файле!) =====
_frontend_dir = os.getenv("FRONTEND_DIR", "")

# Маршрут /update — «спасательный» вход для браузеров, у которых застряла
# первая версия Service Worker. Она работала «кэш-первая»: отдавала "/" и все
# JS из собственного кэша, не спрашивая сервер, — и страница никогда не
# обновлялась. Путь "/update" в её список кэшируемых не входил, поэтому такой
# SW пропускает запрос в сеть и получает свежий HTML. А свежий HTML ссылается
# на файлы с ?v=N — другой ключ кэша, которого у старого SW нет, — так что
# загружаются новые скрипты, ставится новый SW и браузер навсегда выходит
# на автоматическое обновление.
from fastapi.responses import Response
from fastapi import Request


@app.get("/update", include_in_schema=False)
async def update_page(request: Request):
    index_path = os.path.join(_frontend_dir, "index.html")
    if not _frontend_dir or not os.path.isfile(index_path):
        raise HTTPException(status_code=404, detail="Not Found")
    # Отдаём HTML с уникальными метками ассетов (?v=38&u=<время>): такой URL
    # старый Service Worker гарантированно не найдёт в своём кэше (даже если
    # Safari ignoreSearch ведёт себя странно) и сходит в сеть за свежим файлом.
    # Версию ?v=22 держать в синхронности с version.json / CACHE_NAME в sw.js.
    import re
    import time

    with open(index_path, "rb") as f:
        content = f.read()
    stamp = str(int(time.time() * 1000)).encode()
    content = re.sub(rb"\?v=\d+", b"?v=38&u=" + stamp, content)
    return Response(
        content=content,
        media_type="text/html",
        headers={
            "Cache-Control": "no-cache, no-store, must-revalidate",
            "Pragma": "no-cache",
            "Expires": "0",
        },
    )


# Mount "/" — catch-all: Starlette проверяет маршруты по порядку, поэтому он
# обязан идти ПОСЛЕ всех роутеров и WebSocket. Иначе mount перехватывает /ws
# и отдаёт 500, потому что StaticFiles не умеет WebSocket.
# Локально в Docker фронт раздаёт nginx — директории нет, mount не создаётся.
if _frontend_dir and os.path.isdir(_frontend_dir):
    app.mount("/", StaticFiles(directory=_frontend_dir, html=True), name="frontend")
