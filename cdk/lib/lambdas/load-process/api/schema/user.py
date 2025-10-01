from pydantic import BaseModel
from typing import List

class User(BaseModel):
    id: str
    name: str
    groups: List[str] = []
