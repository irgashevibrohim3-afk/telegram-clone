from pydantic_settings import BaseSettings
from typing import List, Optional


class Settings(BaseSettings):
    # ===== App =====
    APP_NAME: str = "TelegramClone"
    APP_ENV: str = "development"
    APP_DEBUG: bool = True
    APP_HOST: str = "0.0.0.0"
    APP_PORT: int = 8000

    # ===== Database (PostgreSQL, asyncpg) =====
    DB_HOST: str = "localhost"
    DB_PORT: int = 5432
    DB_USER: str = "telegram"
    DB_PASSWORD: str = "telegram_password"
    DB_NAME: str = "telegram_clone"

    # Полный URL базы (его подставляет Render автоматически).
    # Если задан — используется вместо DB_HOST/DB_PORT/DB_USER/...
    DATABASE_URL: Optional[str] = None

    @property
    def db_url(self) -> str:
        if self.DATABASE_URL:
            url = self.DATABASE_URL
            # Render отдаёт postgres:// — SQLAlchemy нужен postgresql+asyncpg://
            if url.startswith("postgres://"):
                url = url.replace("postgres://", "postgresql+asyncpg://", 1)
            elif url.startswith("postgresql://"):
                url = url.replace("postgresql://", "postgresql+asyncpg://", 1)
            return url
        return (
            f"postgresql+asyncpg://{self.DB_USER}:{self.DB_PASSWORD}"
            f"@{self.DB_HOST}:{self.DB_PORT}/{self.DB_NAME}"
        )

    # ===== Security =====
    SECRET_KEY: str = "change-this-secret-key-min-32-chars"
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 15
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    ARGON2_SECRET: str = "change-this-argon2-secret"

    # ===== Storage (local | r2 | s3) =====
    STORAGE_BACKEND: str = "local"
    LOCAL_MEDIA_DIR: str = "/app/media"

    # Cloudflare R2 / AWS S3
    S3_ENDPOINT_URL: Optional[str] = None
    S3_BUCKET_NAME: Optional[str] = None
    S3_ACCESS_KEY_ID: Optional[str] = None
    S3_SECRET_ACCESS_KEY: Optional[str] = None
    S3_REGION: str = "auto"
    S3_PUBLIC_URL: Optional[str] = None

    # ===== Redis (optional, WebSocket pub/sub) =====
    REDIS_URL: Optional[str] = "redis://localhost:6379/0"
    USE_REDIS_PUBSUB: bool = False

    # ===== CORS =====
    CORS_ORIGINS: str = "http://localhost:3000"

    @property
    def CORS_ORIGINS_LIST(self) -> List[str]:
        return [o.strip() for o in self.CORS_ORIGINS.split(",") if o.strip()]

    # ===== Rate limiting =====
    RATE_LIMIT_LOGIN: str = "5/minute"
    RATE_LIMIT_REGISTER: str = "3/minute"
    RATE_LIMIT_MESSAGE: str = "30/minute"

    model_config = {"env_file": ".env", "env_file_encoding": "utf-8", "extra": "ignore"}


settings = Settings()
