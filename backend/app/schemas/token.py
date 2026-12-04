from pydantic import BaseModel
from app.schemas.common import BaseSchema


class TokenRefresh(BaseSchema):
    refresh_token: str
