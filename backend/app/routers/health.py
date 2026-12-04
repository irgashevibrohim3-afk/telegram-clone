from fastapi import APIRouter
from app.database import engine
from sqlalchemy import text

router = APIRouter(tags=["health"])


@router.get("/health")
async def health():
    try:
        async with engine.connect() as conn:
            await conn.execute(text("SELECT 1"))
        return {"status": "ok", "database": "connected"}
    except Exception as e:
        return {"status": "degraded", "database": "disconnected", "error": str(e)}
