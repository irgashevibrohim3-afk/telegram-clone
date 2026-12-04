from fastapi import Request, HTTPException, status
from starlette.middleware.base import BaseHTTPMiddleware
import time


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, limit: int = 10, window: int = 60):
        super().__init__(app)
        self.limit = limit
        self.window = window
        self.clients: dict[str, list[float]] = {}

    async def dispatch(self, request: Request, call_next):
        path = request.url.path
        if not any(p in path for p in ["/auth/login", "/auth/register", "/messages"]):
            return await call_next(request)

        client_ip = request.client.host if request.client else "unknown"
        now = time.time()

        timestamps = self.clients.get(client_ip, [])
        timestamps = [t for t in timestamps if now - t < self.window]

        if len(timestamps) >= self.limit:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Слишком много запросов. Попробуйте позже.",
            )

        timestamps.append(now)
        self.clients[client_ip] = timestamps

        return await call_next(request)
