import os
import boto3
import uuid
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Request
from typing import List
from api.schema.user import User
from api.schema.source_file import SourceFile, SourceFileCreate, FileUploadResponse

router = APIRouter()

# DynamoDB setup
dynamodb = boto3.resource('dynamodb')
source_table_name = os.environ.get('SOURCE_TABLE_NAME')
source_table = dynamodb.Table(source_table_name) if source_table_name else None

# S3 setup
etl_bucket_name = os.environ.get('ETL_BUCKET_NAME')
s3_client = boto3.client('s3')

@router.post("/upload", response_model=FileUploadResponse)
async def create_file_upload(file_data: SourceFileCreate, request: Request):
    """Create a presigned URL for file upload"""
    print(f"[DEBUG] create_file_upload called with: {file_data}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    if not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Storage not configured")
    
    try:
        file_id = str(uuid.uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        
        # Create file path: migration_id/source/file_name
        file_path = f"{file_data.migration_id}/source/{file_id}_{file_data.file_name}"
        
        # Create source file record
        source_file_item = {
            'file_id': file_id,
            'migration_id': file_data.migration_id,
            'file_name': file_data.file_name,
            'file_path': file_path,
            'file_size': file_data.file_size,
            'content_type': file_data.content_type,
            'status': 'uploading',
            'created_at': created_at,
            'updated_at': created_at,
            'owner': current_user.name
        }
        
        # Save to DynamoDB
        source_table.put_item(Item=source_file_item)
        
        # Generate presigned URL for upload
        upload_url = s3_client.generate_presigned_url(
            'put_object',
            Params={
                'Bucket': etl_bucket_name,
                'Key': file_path,
                'ContentType': file_data.content_type
            },
            ExpiresIn=3600  # 1 hour
        )
        
        return FileUploadResponse(
            file_id=file_id,
            upload_url=upload_url,
            file_path=file_path
        )
        
    except Exception as e:
        print(f"[DEBUG] Exception in create_file_upload: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to create file upload: {str(e)}")

@router.post("/upload/{file_id}/complete")
async def complete_file_upload(file_id: str, request: Request):
    """Mark file upload as complete"""
    print(f"[DEBUG] complete_file_upload called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # Update file status to uploaded
        updated_at = datetime.now(timezone.utc).isoformat()
        
        # First get the current item to get migration_id for the key
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        item = items[0]
        
        # Update the item
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': item['migration_id']
            },
            UpdateExpression='SET #status = :status, updated_at = :updated_at',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':status': 'uploaded',
                ':updated_at': updated_at
            }
        )
        
        return {"message": "File upload completed successfully"}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in complete_file_upload: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to complete file upload: {str(e)}")

@router.get("/files/{migration_id}", response_model=List[SourceFile])
async def get_migration_files(migration_id: str, request: Request):
    """Get all files for a migration"""
    print(f"[DEBUG] get_migration_files called for migration_id: {migration_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # Query files by migration_id
        response = source_table.scan(
            FilterExpression='migration_id = :migration_id',
            ExpressionAttributeValues={':migration_id': migration_id}
        )
        
        files = []
        for item in response.get('Items', []):
            source_file = SourceFile(
                file_id=item['file_id'],
                migration_id=item['migration_id'],
                file_name=item['file_name'],
                file_path=item['file_path'],
                file_size=item['file_size'],
                content_type=item['content_type'],
                status=item['status'],
                created_at=item['created_at'],
                updated_at=item['updated_at'],
                owner=item['owner']
            )
            files.append(source_file)
        
        # Sort by created_at descending
        files.sort(key=lambda f: f.created_at, reverse=True)
        
        return files
        
    except Exception as e:
        print(f"[DEBUG] Exception in get_migration_files: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get migration files: {str(e)}")
