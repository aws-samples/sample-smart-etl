from fastapi import APIRouter, Query, Request, Depends
from typing import Optional
from .common import handle_errors, check_rate_limit, logger
from .s3_router import (
    list_migration_files, get_migration_download_url, 
    list_files_by_path, get_path_download_url,
    FileListResponse, DownloadResponse
)

# Router setup with rate limiting
load_router = APIRouter(dependencies=[Depends(check_rate_limit)])

@load_router.get("/health")
async def health_check():
    """Health check endpoint."""
    return {"status": "healthy", "service": "load_router"}

@load_router.get("/list", response_model=FileListResponse)
@handle_errors
async def load_list_compat(
    migration_id: Optional[str] = Query(None, description="Migration ID to list files from"),
    path: Optional[str] = Query(None, description="S3 path to list files from"),
    request: Request = None
):
    if migration_id and path:
        raise ValueError("Provide either migration_id or path, not both")
    
    if migration_id:
        logger.info(f"Loading files for migration: {migration_id}")
        result = await list_migration_files(migration_id, request)
    elif path:
        logger.info(f"Loading files for path: {path}")
        result = await list_files_by_path(path, request)
    else:
        raise ValueError("Either migration_id or path parameter is required")
    
    return result

@load_router.get("/download")
@handle_errors
async def load_download_compat(
    file: str = Query(..., description="File name"),
    migration_id: Optional[str] = Query(None, description="Migration ID"),
    path: Optional[str] = Query(None, description="S3 path"),
    execution_id: Optional[str] = Query(None, description="Execution ID"),
    request: Request = None
):
    if migration_id and path:
        raise ValueError("Provide either migration_id or path, not both")
    
    if migration_id:
        logger.info(f"Generating download URL for file '{file}' in migration: {migration_id}")
        result = await get_migration_download_url(migration_id, file=file, execution_id=execution_id, request=request)
    elif path:
        logger.info(f"Generating download URL for file '{file}' in path: {path}")
        result = await get_path_download_url(path=path, file=file, request=request)
    else:
        raise ValueError("Either migration_id or path parameter is required")
    
    return result
