from passlib.context import CryptContext


# argon2 — основной алгоритм хеширования паролей
pwd_context = CryptContext(
    schemes=["argon2"],
    deprecated="auto",
    argon2__time_cost=3,
    argon2__memory_cost=65536,
    argon2__parallelism=4,
)


def hash_password(password: str) -> str:
    """Хеширует пароль через argon2."""
    return pwd_context.hash(password)


def verify_password(plain_password: str, hashed_password: str) -> bool:
    """Проверяет пароль против хеша argon2."""
    return pwd_context.verify(plain_password, hashed_password)
