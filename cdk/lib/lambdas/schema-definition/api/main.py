import os
import json
import logging
from fastapi import FastAPI, HTTPException, Depends, status, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response
from fastapi.security import HTTPAuthorizationCredentials
from mangum import Mangum
import boto3
from starlette.requests import Request
from .schema.models import (
    CreateSchemaRequest, UpdateSchemaRequest, CreateTableRequest,
    CreateColumnRequest, SchemaResponse, ValidationResponse
)
from .schema_service import SchemaService
from .utilities.utils import handle_errors
from .utilities.auth import User, get_current_user
from fastapi.security import HTTPAuthorizationCredentials

# Configure logging for Lambda environment
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# Ensure logging works in Lambda
logger.info("Lambda module initializing...")

# Initialize FastAPI app
app = FastAPI(
    title="ETL Schema Definition API",
    description="API for managing ETL schema definitions with user authentication",
    version="1.0.0",
    docs_url="/docs" if os.getenv("STAGE") != "prod" else None,
    redoc_url="/redoc" if os.getenv("STAGE") != "prod" else None,
)

# CORS middleware
def get_cors_origins():
    """Get CORS origins based on environment"""
    stage = os.getenv("STAGE", "dev")
    frontend_url = os.getenv("FRONTEND_URL", "")
    
    if stage != "prod":
        return ["*"]
    
    # Production origins
    origins = ["http://localhost:5173"]  # Always allow localhost for development
    
    if frontend_url:
        origins.append(frontend_url)
    
    return origins

cors_origins = get_cors_origins()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allows all origins
    allow_credentials=True,
    allow_methods=["*"],  # Allows all methods
    allow_headers=["*"],  # Allows all headers
    expose_headers=["*"],
       max_age=600,
)

# Initialize AWS clients with proper configuration
def get_aws_config():
    """Get AWS configuration for boto3 clients"""
    config = {
        'region_name': os.getenv('AWS_REGION', 'us-east-1')
    }
    
    # For LocalStack or custom endpoints
    endpoint_url = os.getenv('AWS_ENDPOINT_URL')
    if endpoint_url:
        config['endpoint_url'] = endpoint_url
    
    return config

aws_config = get_aws_config()
dynamodb = boto3.resource('dynamodb', **aws_config)
s3_client = boto3.client('s3', **aws_config)

# Initialize service
schema_service = SchemaService(
    dynamodb_table=os.getenv('DYNAMODB_TABLE'),
    s3_bucket=os.getenv('S3_BUCKET')
)

def is_running_on_lambda():
    return os.environ.get('AWS_LAMBDA_FUNCTION_NAME') is not None

# FastAPI pre-request process to apply to all http requests going through this handler
@app.middleware("http")
async def add_current_user_to_request(request: Request, call_next):
    print(f"[DEBUG] Request method: {request.method}")
    print(f"[DEBUG] Request URL: {request.url}")
     
    if is_running_on_lambda():
        authorization = request.headers.get("Authorization")
        if authorization:
            token_str = authorization.split(" ")[1]
            token = HTTPAuthorizationCredentials(
                scheme="Bearer", credentials=token_str
            )
            request.state.current_user = get_current_user(token)
    else:
        request.state.current_user = User(
            id="test_user", name="test_user", groups=[])

    response = await call_next(request)
    
    # Add CORS headers to all responses
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-Requested-With"
    
    return response

@app.get("/health")
async def health_check():
    return {
        "status": "healthy", 
        "service": "schema-definition"
    }

@app.get("/schemas", response_model=list[SchemaResponse])
@handle_errors
async def list_schemas(request: Request):
    """List all schemas"""
    try:
        schemas = schema_service.list_all_schemas()
        return [SchemaResponse.from_schema(schema) for schema in schemas]
    except Exception as e:
        logger.error(f"Error listing schemas: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve schemas"
        )

@app.post("/schemas", response_model=SchemaResponse, status_code=status.HTTP_201_CREATED)
@handle_errors
async def create_schema(
    schema_request: CreateSchemaRequest,
    request: Request
):
    """Create a new schema"""
    current_user: User = request.state.current_user
    logger.info(f"Creating schema for user {current_user.name} with data: {schema_request}")
    try:
        schema = schema_service.create_schema(
            user_id=current_user.name,
            name=schema_request.name,
            description=schema_request.description
        )
        logger.info(f"Successfully created schema {schema.schema_id} for user {current_user.name}")
        return SchemaResponse.from_schema(schema)
    except ValueError as e:
        logger.warning(f"Validation error creating schema for user {current_user.name}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Error creating schema for user {current_user.name}: {str(e)}", exc_info=True)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create schema"
        )

@app.get("/schemas/{schema_id}", response_model=SchemaResponse)
@handle_errors
async def get_schema(
    schema_id: str,
    request: Request
):
    """Get a specific schema"""
    try:
        schema = schema_service.get_schema_by_id(schema_id)
        if not schema:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        # Return the complete schema instead of just metadata summary
        return {
            "schema_id": schema.schema_id,
            "name": schema.name,
            "description": schema.description,
            "created_at": schema.created_at,
            "updated_at": schema.updated_at,
            "table_count": len(schema.tables),
            "processing_order_set": len(schema.processing_order) > 0,
            "processing_order": schema.processing_order,
            "tables": [table.model_dump() for table in schema.tables]
        }
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error retrieving schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve schema"
        )

@app.put("/schemas/{schema_id}", response_model=SchemaResponse)
@handle_errors
async def update_schema(
    schema_id: str,
    schema_request: UpdateSchemaRequest,
    request: Request
):
    """Update a schema"""
    try:
        # Check if this is a complete schema update (has tables data) or just basic update
        if schema_request.tables is not None:
            # Complete schema update
            schema = schema_service.update_complete_schema_by_id(
                schema_id=schema_id,
                name=schema_request.name,
                description=schema_request.description,
                tables=schema_request.tables,
                processing_order=schema_request.processing_order,
                processing_order_set=schema_request.processing_order_set
            )
            logger.info(f"Updated complete schema {schema_id} with {len(schema_request.tables) if schema_request.tables else 0} tables")
        else:
            # Basic schema update (name/description only)
            schema = schema_service.update_schema_by_id(
                schema_id=schema_id,
                name=schema_request.name,
                description=schema_request.description
            )
            
        if not schema:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        # Return the complete schema instead of just metadata summary
        return {
            "schema_id": schema.schema_id,
            "name": schema.name,
            "description": schema.description,
            "created_at": schema.created_at,
            "updated_at": schema.updated_at,
            "table_count": len(schema.tables),
            "processing_order_set": len(schema.processing_order) > 0,
            "processing_order": schema.processing_order,
            "tables": [table.model_dump() for table in schema.tables]
        }
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Error updating schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to update schema"
        )

@app.delete("/schemas/{schema_id}", status_code=status.HTTP_204_NO_CONTENT)
@handle_errors
async def delete_schema(
    schema_id: str,
    request: Request
):
    """Delete a schema"""
    try:
        success = schema_service.delete_schema_by_id(schema_id)
        if not success:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error deleting schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to delete schema"
        )

@app.get("/schemas/{schema_id}/export")
@handle_errors
async def export_schema(
    schema_id: str,
    request: Request
):
    """Export schema as YAML"""
    try:
        yaml_content = schema_service.export_schema_yaml_by_id(schema_id)
        if not yaml_content:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        
        return Response(
            content=yaml_content,
            media_type="application/x-yaml",
            headers={
                "Content-Disposition": f"attachment; filename=schema_{schema_id}.yaml"
            }
        )
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error exporting schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to export schema"
        )

@app.post("/schemas/{schema_id}/tables", response_model=SchemaResponse)
@handle_errors
async def add_table(
    schema_id: str,
    table_request: CreateTableRequest,
    request: Request
):
    """Add a table to a schema"""
    try:
        schema = schema_service.add_table_by_schema_id(
            schema_id=schema_id,
            name=table_request.name,
            description=table_request.description
        )
        if not schema:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        return SchemaResponse.from_schema(schema)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Error adding table to schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to add table"
        )

@app.post("/schemas/{schema_id}/tables/{table_id}/columns", response_model=SchemaResponse)
@handle_errors
async def add_column(
    schema_id: str,
    table_id: str,
    column_request: CreateColumnRequest,
    request: Request
):
    """Add a column to a table"""
    try:
        # Find the owner from DynamoDB to maintain the existing add_column method
        response = schema_service.table.scan(
            FilterExpression='schema_id = :schema_id',
            ExpressionAttributeValues={':schema_id': schema_id}
        )
        
        if not response['Items']:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        
        from .schema.models import UserSchemaMetadata
        metadata = UserSchemaMetadata.from_dynamodb_item(response['Items'][0])
        user_id = metadata.user_id
        
        schema = schema_service.add_column(
            user_id=user_id,
            schema_id=schema_id,
            table_id=table_id,
            name=column_request.name,
            column_type=column_request.type,
            description=column_request.description,
            nullable=column_request.nullable,
            mandatory=column_request.mandatory,
            primary_key=column_request.primary_key,
            foreign_key=column_request.foreign_key,
            unique=column_request.unique,
            default_value=column_request.default_value
        )
        if not schema:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema or table not found"
            )
        return SchemaResponse.from_schema(schema)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Error adding column to table {table_id} in schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to add column"
        )

@app.post("/schemas/{schema_id}/validate", response_model=ValidationResponse)
@handle_errors
async def validate_schema(
    schema_id: str,
    request: Request
):
    """Validate a schema"""
    try:
        validation_result = schema_service.validate_schema_by_id(schema_id)
        if validation_result is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        return ValidationResponse(**validation_result)
    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error validating schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to validate schema"
        )

@app.put("/schemas/{schema_id}/processing-order", response_model=SchemaResponse)
@handle_errors
async def set_processing_order(
    schema_id: str,
    table_ids: list[str],
    request: Request
):
    """Set the processing order for tables in a schema"""
    try:
        # Find the owner from DynamoDB to maintain the existing set_processing_order method
        response = schema_service.table.scan(
            FilterExpression='schema_id = :schema_id',
            ExpressionAttributeValues={':schema_id': schema_id}
        )
        
        if not response['Items']:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        
        from .schema.models import UserSchemaMetadata
        metadata = UserSchemaMetadata.from_dynamodb_item(response['Items'][0])
        user_id = metadata.user_id
        
        schema = schema_service.set_processing_order(
            user_id=user_id,
            schema_id=schema_id,
            table_ids=table_ids
        )
        if not schema:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Schema not found"
            )
        return SchemaResponse.from_schema(schema)
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(e)
        )
    except Exception as e:
        logger.error(f"Error setting processing order for schema {schema_id}: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to set processing order"
        )

# Handle OPTIONS requests for CORS
@app.options("/{full_path:path}")
async def options_handler():
    return {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
    }

# Lambda handler
def lambda_handler(event, context):
    """AWS Lambda handler using Mangum"""
    print(f"[DEBUG] Lambda event: {event}")
    print(f"[DEBUG] HTTP method: {event.get('httpMethod')}")
    print(f"[DEBUG] Resource path: {event.get('resource')}")
    try:
        asgi_handler = Mangum(app)
        return asgi_handler(event, context)
    except Exception as e:
        logger.error(f"Lambda handler error: {str(e)}")
        return {
            'statusCode': 500,
            'body': json.dumps({'error': 'Internal server error'})
        }

# For local development
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=8000)
