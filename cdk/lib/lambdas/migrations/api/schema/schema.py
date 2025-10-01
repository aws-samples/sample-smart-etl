from pydantic import BaseModel
from typing import Optional
from api.schema.base import BaseSchema

class Schema(BaseModel):
    id: str
    name: str
    description: Optional[str] = None