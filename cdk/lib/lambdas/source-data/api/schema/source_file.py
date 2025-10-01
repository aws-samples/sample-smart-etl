from pydantic import BaseModel
from typing import Optional
from datetime import datetime

class SourceFileCreate(BaseModel):
    migration_id: str
    file_name: str
    file_size: int
    content_type: str

class SourceFile(BaseModel):
    file_id: str
    migration_id: str
    file_name: str
    file_path: str
    file_size: int
    content_type: str
    status: str  # uploaded, analyzing, analyzed, processed, error
    created_at: str
    updated_at: str
    owner: str

class FileUploadResponse(BaseModel):
    file_id: str
    upload_url: str
    file_path: str