from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker, AsyncSession
from app.models.base import Base
from app.config import settings


# Асинхронный движок SQLAlchemy 2.0 с драйвером asyncpg (PostgreSQL)
engine = create_async_engine(
    settings.db_url,
    echo=settings.APP_DEBUG,
    pool_pre_ping=True,
)

# Фабрика асинхронных сессий
async_session_maker = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


async def get_db() -> AsyncSession:
    """Зависимость FastAPI: выдаёт сессию БД и гарантирует закрытие."""
    async with async_session_maker() as session:
        yield session


async def init_db() -> None:
    """Создаёт все таблицы при старте (если Alembic не применён)."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
