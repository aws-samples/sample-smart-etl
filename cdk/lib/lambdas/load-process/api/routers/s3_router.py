from fastapi import APIRouter, HTTPException, Query, Request, Depends
from typing import List, Dict, Any, Optional
from pydantic import BaseModel
import os
from .common import (
    handle_errors, AWSClientFactory, parse_s3_path,
    extract_execution_id, check_rate_limit, logger, S3PathModel, FileNameModel
)
from .utilities import config

# Configuration
ETL_BUCKET = config.etl_bucket

# Response models
class FileInfo(BaseModel):
    name: str
    filename: str
    size: int
    lastModified: str
    executionId: Optional[str] = None

class FileListResponse(BaseModel):
    files: List[FileInfo]

class DownloadResponse(BaseModel):
    downloadUrl: str

class FileContentResponse(BaseModel):
    content: str

# Router setup
s3_router = APIRouter(dependencies=[Depends(check_rate_limit)])

@s3_router.get("/health")
async def health_check():
    """Health check endpoint."""
    return {"status": "healthy", "service": "s3_router"}

@s3_router.get("/files/{bucket_name}", response_model=List[str])
@handle_errors
async def list_csv_files(bucket_name: str, request: Request):
    """List all CSV files in the specified S3 bucket (with size limits)."""
    s3_client = AWSClientFactory.get_s3_client()
    
    # Validate bucket name
    if not bucket_name or len(bucket_name) > 63:
        raise ValueError("Invalid bucket name")
    
    paginator = s3_client.get_paginator('list_objects_v2')
    page_iterator = paginator.paginate(Bucket=bucket_name)
    
    files = []
    file_count = 0
    
    for page in page_iterator:
        if 'Contents' in page:
            for obj in page['Contents']:
                if file_count >= 1000:
                    logger.warning(f"Reached max files limit (1000)")
                    break
                    
                if obj['Key'].lower().endswith('.csv'):
                    files.append(obj['Key'])
                    file_count += 1
        
        if file_count >= 1000:
            break
    
    return files

@s3_router.get("/files/{bucket_name}/{file_key}", response_model=FileContentResponse)
@handle_errors
async def get_csv_file(bucket_name: str, file_key: str, request: Request):
    """Get the contents of a specific CSV file from the S3 bucket."""
    s3_client = AWSClientFactory.get_s3_client()
    
    # Validate inputs
    if not file_key.lower().endswith('.csv'):
        raise ValueError("File must be a CSV")
    
    FileNameModel(filename=file_key)  # Validate filename
    
    # Check if file exists
    try:
        s3_client.head_object(Bucket=bucket_name, Key=file_key)
    except s3_client.exceptions.NoSuchKey:
        raise HTTPException(status_code=404, detail="File not found")
    
    response = s3_client.get_object(Bucket=bucket_name, Key=file_key)
    content = response['Body'].read().decode('utf-8')
    
    return FileContentResponse(content=content)

@s3_router.get("/migration/{migration_id}/list", response_model=FileListResponse)
@handle_errors
async def list_migration_files(migration_id: str, request: Request):
    """List CSV files from the specified migration ID (processed files only)."""
    s3_client = AWSClientFactory.get_s3_client()
    
    logger.info(f"[LIST] Starting file listing for migration {migration_id}")
    
    # Validate migration ID
    if not migration_id or len(migration_id) > 100:
        logger.error(f"[LIST] Invalid migration ID: {migration_id}")
        raise ValueError("Invalid migration ID")
    
    bucket = ETL_BUCKET
    prefix = f"{migration_id}/processed"
    
    logger.info(f"[LIST] Using bucket: {bucket}")
    logger.info(f"[LIST] Using prefix: {prefix}")
    
    try:
        paginator = s3_client.get_paginator('list_objects_v2')
        page_iterator = paginator.paginate(Bucket=bucket, Prefix=prefix)
        
        files = []
        file_count = 0
        all_keys = []
        
        for page in page_iterator:
            if 'Contents' in page:
                for obj in page['Contents']:
                    key = obj['Key']
                    all_keys.append(key)
                    
                    if file_count >= 1000:
                        logger.warning(f"[LIST] Reached max files limit (1000)")
                        break
                        
                    if key.lower().endswith('.csv'):
                        filename = key.split('/')[-1]
                        
                        # Extract execution ID from the path structure
                        # Expected: migration_id/processed/execution-{execution_id}/filename
                        key_parts = key.split('/')
                        execution_id = None
                        
                        if len(key_parts) >= 4 and 'processed' in key_parts:
                            processed_idx = key_parts.index('processed')
                            if processed_idx + 1 < len(key_parts):
                                execution_dir = key_parts[processed_idx + 1]
                                if execution_dir.startswith('execution-'):
                                    execution_id = execution_dir.replace('execution-', '')
                                    logger.info(f"[LIST] Found file {filename} with execution ID: {execution_id}")
                                else:
                                    logger.warning(f"[LIST] Unexpected directory structure: {execution_dir}")
                        
                        files.append(FileInfo(
                            name=key,  # Full S3 key for reference
                            filename=filename,
                            size=obj['Size'],
                            lastModified=obj['LastModified'].isoformat(),
                            executionId=execution_id
                        ))
                        file_count += 1
            
            if file_count >= 1000:
                break
        
        logger.info(f"[LIST] Found {file_count} CSV files in migration {migration_id}")
        
        if file_count == 0:
            logger.warning(f"[LIST] No CSV files found in migration {migration_id}")
            logger.warning(f"[LIST] All objects found (first 10):")
            for key in all_keys[:10]:
                logger.warning(f"[LIST]   - {key}")
            if len(all_keys) > 10:
                logger.warning(f"[LIST]   ... and {len(all_keys) - 10} more objects")
        
        return FileListResponse(files=files)
        
    except Exception as e:
        logger.error(f"[LIST] Error listing files for migration {migration_id}: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Error listing files: {str(e)}")

@s3_router.get("/migration/{migration_id}/download", response_model=DownloadResponse)
@handle_errors
async def get_migration_download_url(
    migration_id: str,
    file: str = Query(...),
    execution_id: Optional[str] = Query(None),
    request: Request = None
):
    """Generate a presigned URL for downloading a migration file."""
    s3_client = AWSClientFactory.get_s3_client()
    
    logger.info(f"[DOWNLOAD] Starting download request for migration {migration_id}, file {file}")
    
    # Validate inputs
    if not migration_id or len(migration_id) > 100:
        logger.error(f"[DOWNLOAD] Invalid migration ID: {migration_id}")
        raise ValueError("Invalid migration ID")
    
    FileNameModel(filename=file)  # Validate filename
    logger.info(f"[DOWNLOAD] File name validation passed: {file}")
    
    bucket = ETL_BUCKET
    logger.info(f"[DOWNLOAD] Using bucket: {bucket}")
    
    # If execution_id is provided, use it directly
    if execution_id:
        object_key = f"{migration_id}/processed/execution-{execution_id}/{file}"
        logger.info(f"[DOWNLOAD] Using provided execution ID: {execution_id}")
        logger.info(f"[DOWNLOAD] Constructed object key: {object_key}")
        
    else:
        # Search for the file in all execution directories
        logger.info(f"[DOWNLOAD] No execution ID provided, searching for file in all executions...")
        
        try:
            prefix = f"{migration_id}/processed/"
            logger.info(f"[DOWNLOAD] Searching with prefix: {prefix}")
            
            paginator = s3_client.get_paginator('list_objects_v2')
            page_iterator = paginator.paginate(Bucket=bucket, Prefix=prefix)
            
            found_key = None
            available_files = []
            search_count = 0
            
            for page in page_iterator:
                if 'Contents' in page:
                    for obj in page['Contents']:
                        key = obj['Key']
                        available_files.append(key)
                        search_count += 1
                        
                        logger.info(f"[DOWNLOAD] Examining S3 object: {key}")
                        
                        # Check if this is the file we're looking for
                        if key.endswith(f"/{file}"):
                            found_key = key
                            logger.info(f"[DOWNLOAD] ✅ Found matching file: {key}")
                            break
                        elif key.endswith(f"{file}"):  # Also check without leading slash
                            found_key = key
                            logger.info(f"[DOWNLOAD] ✅ Found matching file (no slash): {key}")
                            break
                
                if found_key:
                    break
            
            logger.info(f"[DOWNLOAD] Search completed: examined {search_count} objects")
            
            if not found_key:
                logger.error(f"[DOWNLOAD] ❌ File '{file}' not found in migration '{migration_id}'")
                logger.error(f"[DOWNLOAD] Total objects found: {len(available_files)}")
                logger.error(f"[DOWNLOAD] Available files in migration (first 20):")
                for i, af in enumerate(available_files[:20]):
                    logger.error(f"[DOWNLOAD]   {i+1:2d}. {af}")
                if len(available_files) > 20:
                    logger.error(f"[DOWNLOAD]   ... and {len(available_files) - 20} more files")
                
                # Extract just filenames for the error message
                csv_files = [f.split('/')[-1] for f in available_files if f.endswith('.csv')]
                logger.error(f"[DOWNLOAD] CSV files found: {csv_files}")
                
                raise HTTPException(
                    status_code=404, 
                    detail=f"File '{file}' not found in migration '{migration_id}'. Available CSV files: {csv_files[:5]}"
                )
            
            object_key = found_key
            logger.info(f"[DOWNLOAD] Using object key: {object_key}")
            
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"[DOWNLOAD] Error searching for file: {str(e)}")
            raise HTTPException(status_code=500, detail=f"Error searching for file: {str(e)}")
    
    # Verify file exists
    logger.info(f"[DOWNLOAD] Verifying file exists at: s3://{bucket}/{object_key}")
    try:
        response = s3_client.head_object(Bucket=bucket, Key=object_key)
        file_size = response.get('ContentLength', 0)
        last_modified = response.get('LastModified', 'unknown')
        logger.info(f"[DOWNLOAD] File verified - Size: {file_size} bytes, Last Modified: {last_modified}")
    except s3_client.exceptions.NoSuchKey:
        logger.error(f"[DOWNLOAD] File not found at final path: s3://{bucket}/{object_key}")
        raise HTTPException(status_code=404, detail=f"File not found at path: {object_key}")
    except Exception as e:
        logger.error(f"[DOWNLOAD] Error verifying file: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Error verifying file: {str(e)}")
    
    # Generate presigned URL
    try:
        logger.info(f"[DOWNLOAD] Generating presigned URL for: s3://{bucket}/{object_key}")
        download_url = s3_client.generate_presigned_url(
            'get_object',
            Params={'Bucket': bucket, 'Key': object_key},
            ExpiresIn=3600  # 1 hour
        )
        logger.info(f"[DOWNLOAD] Successfully generated presigned URL (expires in 1 hour)")
        return DownloadResponse(downloadUrl=download_url)
    except Exception as e:
        logger.error(f"[DOWNLOAD] Error generating presigned URL: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Error generating download URL: {str(e)}")

@s3_router.get("/path/list", response_model=FileListResponse)
@handle_errors
async def list_files_by_path(
    path: str = Query(..., description="S3 path (e.g., s3://bucket/prefix)"),
    request: Request = None
):
    """List CSV files from the specified S3 path with execution-aware logic."""
    s3_client = AWSClientFactory.get_s3_client()
    
    # Validate S3 path
    S3PathModel(path=path)
    bucket, prefix = parse_s3_path(path)
    
    # Ensure we're looking at processed files
    if not prefix.endswith('/processed/') and not prefix.endswith('/processed'):
        prefix = f"{prefix}/processed/" if prefix else "processed/"
    
    paginator = s3_client.get_paginator('list_objects_v2')
    page_iterator = paginator.paginate(Bucket=bucket, Prefix=prefix)
    
    files = []
    file_count = 0
    
    for page in page_iterator:
        if 'Contents' in page:
            for obj in page['Contents']:
                if file_count >= 1000:
                    break
                    
                if obj['Key'].lower().endswith('.csv'):
                    
                    filename = obj['Key'].split('/')[-1]
                    
                    # Extract execution ID
                    key_parts = obj['Key'].split('/')
                    execution_id = None
                    if 'processed' in key_parts:
                        processed_idx = key_parts.index('processed')
                        if processed_idx + 1 < len(key_parts):
                            execution_dir = key_parts[processed_idx + 1]
                            execution_id = extract_execution_id(execution_dir)
                    
                    files.append(FileInfo(
                        name=obj['Key'],
                        filename=filename,
                        size=obj['Size'],
                        lastModified=obj['LastModified'].isoformat(),
                        executionId=execution_id
                    ))
                    file_count += 1
        
        if file_count >= 1000:
            break
    
    return FileListResponse(files=files)

@s3_router.get("/path/download", response_model=DownloadResponse)
@handle_errors
async def get_path_download_url(
    path: str = Query(..., description="S3 path (e.g., s3://bucket/prefix)"),
    file: str = Query(..., description="File name"),
    request: Request = None
):
    """Generate a presigned URL for downloading a file from S3 path."""
    s3_client = AWSClientFactory.get_s3_client()
    
    # Validate inputs
    S3PathModel(path=path)
    FileNameModel(filename=file)
    
    bucket, prefix = parse_s3_path(path)
    
    # Construct object key
    if prefix:
        object_key = f"{prefix}/{file}" if not prefix.endswith('/') else f"{prefix}{file}"
    else:
        object_key = file
    
    # Verify file exists
    try:
        s3_client.head_object(Bucket=bucket, Key=object_key)
    except s3_client.exceptions.NoSuchKey:
        raise HTTPException(status_code=404, detail="File not found")
    
    download_url = s3_client.generate_presigned_url(
        'get_object',
        Params={'Bucket': bucket, 'Key': object_key},
        ExpiresIn=3600  # 1 hour
    )
    
    return DownloadResponse(downloadUrl=download_url)
