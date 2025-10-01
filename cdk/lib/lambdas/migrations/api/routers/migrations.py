import os
import boto3
import uuid
import traceback
import json
import yaml
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Request
from typing import List
from api.schema.migration import Migration, MigrationCreate
from api.schema.user import User

router = APIRouter()

def _get_aws_config():
    """Get AWS configuration for LocalStack or production"""
    aws_config = {}
    
    # Check if we're in LocalStack environment
    endpoint_url = os.environ.get('AWS_ENDPOINT_URL')
    if endpoint_url:
        print(f"[DEBUG] Using LocalStack endpoint: {endpoint_url}")
        aws_config['endpoint_url'] = endpoint_url
        aws_config['region_name'] = os.environ.get('AWS_REGION', 'us-east-1')
    
    return aws_config

# Get AWS configuration
aws_config = _get_aws_config()

# DynamoDB setup
dynamodb = boto3.resource('dynamodb', **aws_config)
migrations_table_name = os.environ.get('MIGRATIONS_TABLE_NAME')
migrations_table = dynamodb.Table(migrations_table_name) if migrations_table_name else None

# S3 setup
migrations_bucket_name = os.environ.get('MIGRATIONS_BUCKET')
schemas_bucket_name = os.environ.get('SCHEMAS_BUCKET')
print(f"[DEBUG] migrations_bucket_name from env: {migrations_bucket_name}")
print(f"[DEBUG] schemas_bucket_name from env: {schemas_bucket_name}")
print(f"[DEBUG] AWS config for S3: {aws_config}")

s3 = boto3.resource('s3', **aws_config)
s3_client = boto3.client('s3', **aws_config)
migrations_bucket = s3.Bucket(migrations_bucket_name) if migrations_bucket_name else None

print(f"[DEBUG] migrations_bucket initialized: {migrations_bucket is not None}")

def _copy_schema_to_migration(user_id: str, schema_id: str, migration_id: str):
    """Copy existing schema from schema service to migration location"""
    try:
        if not schemas_bucket_name or not migrations_bucket_name:
            print(f"[DEBUG] Missing bucket configuration, skipping schema copy")
            return
        
        # Schema service stores at: schemas/{user_id}/{schema_id}/schema.json
        schema_s3_key = f"schemas/{user_id}/{schema_id}/schema.json"
        print(f"[DEBUG] Looking for schema at: {schema_s3_key} in bucket: {schemas_bucket_name}")
        
        # Try to get the schema from schema service bucket
        try:
            schema_response = s3_client.get_object(
                Bucket=schemas_bucket_name,
                Key=schema_s3_key
            )
            schema_content = schema_response['Body'].read().decode('utf-8')
            schema_data = json.loads(schema_content)
            print(f"[DEBUG] Found schema: {schema_data.get('name', 'Unknown')}")
            
            # Convert JSON schema to YAML format expected by source-data service
            yaml_content = yaml.dump(schema_data, default_flow_style=False, sort_keys=False)
            
            # Save to migration location: {migration_id}/source/schema_{migration_id}.yaml
            migration_schema_key = f"{migration_id}/source/schema_{migration_id}.yaml"
            print(f"[DEBUG] Copying schema to: {migration_schema_key} in bucket: {migrations_bucket_name}")
            
            s3_client.put_object(
                Bucket=migrations_bucket_name,
                Key=migration_schema_key,
                Body=yaml_content,
                ContentType='application/x-yaml'
            )
            
            print(f"[DEBUG] Successfully linked schema {schema_id} to migration {migration_id}")
            
        except s3_client.exceptions.NoSuchKey:
            print(f"[WARNING] Schema {schema_id} not found for user {user_id} - migration will proceed without linked schema")
        except Exception as e:
            print(f"[ERROR] Failed to copy schema: {str(e)}")
            # Don't fail the migration creation if schema copy fails
            
    except Exception as e:
        print(f"[ERROR] Exception in _copy_schema_to_migration: {str(e)}")
        # Don't fail the migration creation if schema linking fails

@router.get("/", response_model=List[Migration])
async def get_migrations(request: Request):
    """Get all migrations for the current user"""
    print(f"[DEBUG] get_migrations called")
    print(f"[DEBUG] migrations_table_name: {migrations_table_name}")

    current_user: User = request.state.current_user
    
    if not migrations_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # In a real implementation, you'd filter by user or use GSI
        response = migrations_table.scan()
        migrations = []
        
        for item in response.get('Items', []):
            # Filter by owner or return all for now
            migration = Migration(
                id=item['id'],
                job_name=item['job_name'],
                schema_id=item['schema_id'],
                status=item.get('status', 'pending'),
                progress=item.get('progress', 0),
                created_at=item['created'],
                owner=item['owner']
            )
            migrations.append(migration)
        
        # Sort: current owner first, then by created_at descending
        migrations.sort(key=lambda m: (m.owner != current_user.name, m.created_at), reverse=True)
        
        return migrations
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to fetch migrations: {str(e)}")

@router.post("/", response_model=Migration)
async def create_migration(migration_data: MigrationCreate, request: Request):
    """Create a new migration"""
    print(f"[DEBUG] Content-Type: {request.headers.get('content-type')}")
    print(f"[DEBUG] All headers: {dict(request.headers)}")
    print(f"[DEBUG] migration_data: {migration_data}")
    
    current_user: User = request.state.current_user
    
    if not migrations_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        migration_id = str(uuid.uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        
        # Create migration item
        migration_item = {
            'id': migration_id,
            'job_name': migration_data.job_name,
            'schema_id': migration_data.schema_id,
            'status': 'pending',
            'progress': 0,
            'created': created_at,
            'owner': current_user.name
        }
        
        # Save to DynamoDB
        migrations_table.put_item(Item=migration_item)
        
        # Create S3 folder structure
        if migrations_bucket:
            for subfolder in ['source', 'mapping', 'transform', 'load']:
                key = f"{migration_id}/{subfolder}/"
                migrations_bucket.put_object(Key=key, Body=b'')
        
        # Link existing schema to migration if schema_id is provided
        if migration_data.schema_id:
            print(f"[DEBUG] Linking schema {migration_data.schema_id} to migration {migration_id}")
            _copy_schema_to_migration(current_user.name, migration_data.schema_id, migration_id)
        
        # Return created migration (map created to created_at for the model)
        return Migration(
            id=migration_item['id'],
            job_name=migration_item['job_name'],
            schema_id=migration_item['schema_id'],
            status=migration_item['status'],
            progress=migration_item['progress'],
            created_at=migration_item['created'],
            owner=migration_item['owner']
        )
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to create migration: {str(e)}")

@router.get("/{migration_id}", response_model=Migration)
async def get_migration(migration_id: str, request: Request):
    """Get a specific migration by ID"""
    print(f"[DEBUG] get_migration called with migration_id: {migration_id}")
    print(f"[DEBUG] migrations_table_name: {migrations_table_name}")
    
    current_user: User = request.state.current_user
    print(f"[DEBUG] current_user: {current_user.name}")
    
    if not migrations_table:
        print(f"[DEBUG] migrations_table is None")
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # First, scan to find the item by id since we don't have the created timestamp
        print(f"[DEBUG] Scanning table for migration_id: {migration_id}")
        response = migrations_table.scan(
            FilterExpression='id = :id',
            ExpressionAttributeValues={':id': migration_id}
        )
        print(f"[DEBUG] DynamoDB response: {response}")
        
        items = response.get('Items', [])
        if not items:
            print(f"[DEBUG] No items found for migration_id: {migration_id}")
            raise HTTPException(status_code=404, detail="Migration not found")
        
        item = items[0]  # Take the first (should be only) match
        print(f"[DEBUG] Found item: {item}")
        
        migration = Migration(
            id=item['id'],
            job_name=item['job_name'],
            schema_id=item['schema_id'],
            status=item.get('status', 'pending'),
            progress=item.get('progress', 0),
            created_at=item['created'],
            owner=item['owner']
        )
        print(f"[DEBUG] Created migration object: {migration}")
        return migration
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception occurred: {str(e)}")
        print(f"[DEBUG] Exception type: {type(e)}")
        import traceback
        print(f"[DEBUG] Traceback: {traceback.format_exc()}")
        raise HTTPException(status_code=500, detail=f"Failed to fetch migration: {str(e)}")

@router.delete("/{migration_id}")
async def delete_migration(migration_id: str, request: Request):
    """Delete a migration and all associated data"""
    print(f"[DEBUG] delete_migration called with migration_id: {migration_id}")
    
    current_user: User = request.state.current_user
    
    if not migrations_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # First, get the migration to verify it exists and get the created timestamp
        response = migrations_table.scan(
            FilterExpression='id = :id',
            ExpressionAttributeValues={':id': migration_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="Migration not found")
        
        item = items[0]
        
        # Delete from DynamoDB
        migrations_table.delete_item(
            Key={
                'id': migration_id,
                'created': item['created']
            }
        )
        
        # Delete S3 folder and all contents
        if migrations_bucket:
            # List all objects with the migration_id prefix
            objects_to_delete = []
            for obj in migrations_bucket.objects.filter(Prefix=f"{migration_id}/"):
                objects_to_delete.append({'Key': obj.key})
            
            # Delete objects in batches
            if objects_to_delete:
                migrations_bucket.delete_objects(
                    Delete={'Objects': objects_to_delete}
                )
        
        return {"message": "Migration deleted successfully"}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in delete_migration: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to delete migration: {str(e)}")
