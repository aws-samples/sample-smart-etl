from typing import Optional
from api.schema.base import BaseSchema

class MigrationCreate(BaseSchema):
    job_name: str
    schema_id: str

class Migration(BaseSchema):
    id: str
    job_name: str
    schema_id: str
    schema_name: Optional[str] = None
    status: str = "pending"
    progress: int = 0
    created_at: str
    owner: str