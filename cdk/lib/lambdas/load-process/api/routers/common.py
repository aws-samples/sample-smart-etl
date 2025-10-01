import logging
import time
import uuid
from typing import Any, Dict, Optional
from functools import wraps
from fastapi import HTTPException, Request
from pydantic import BaseModel, validator
import re
import boto3
from botocore.exceptions import ClientError

# Configure structured logging
logging.basicConfig(
    level=getattr(logging, "INFO"),
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

# Pydantic models for validation
class S3PathModel(BaseModel):
    path: str
    
    @validator('path')
    def validate_s3_path(cls, v):
        if not v.startswith('s3://'):
            raise ValueError('Path must start with s3://')
        if not re.match(r'^s3://[a-z0-9][a-z0-9.-]*[a-z0-9]/.*$', v):
            raise ValueError('Invalid S3 path format')
        return v

class FileNameModel(BaseModel):
    filename: str
    
    @validator('filename')
    def validate_filename(cls, v):
        if not v or len(v) > 255:
            raise ValueError('Filename must be 1-255 characters')
        if '..' in v or '/' in v:
            raise ValueError('Invalid filename characters')
        return v

# Error handling decorator
def handle_errors(func):
    @wraps(func)
    async def wrapper(*args, **kwargs):
        request_id = str(uuid.uuid4())[:8]
        start_time = time.time()
        
        try:
            logger.info(f"[{request_id}] Starting {func.__name__}")
            result = await func(*args, **kwargs)
            duration = time.time() - start_time
            logger.info(f"[{request_id}] Completed {func.__name__} in {duration:.2f}s")
            return result
            
        except ValueError as e:
            logger.warning(f"[{request_id}] Validation error in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=400, 
                detail=str(e),
                headers={
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
                    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Origin, X-Requested-With, X-Api-Key"
                }
            )
        except ClientError as e:
            error_code = e.response['Error']['Code']
            error_message = e.response['Error'].get('Message', 'Unknown AWS error')
            logger.error(f"[{request_id}] AWS ClientError in {func.__name__}: {error_code} - {error_message}")
            logger.error(f"[{request_id}] Full AWS error response: {e.response}")
            
            cors_headers = {
                "Access-Control-Allow-Origin": "*",
                "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
                "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Origin, X-Requested-With, X-Api-Key"
            }
            
            if error_code == 'NoSuchBucket':
                logger.error(f"[{request_id}] S3 bucket not found")
                raise HTTPException(status_code=404, detail="S3 bucket not found", headers=cors_headers)
            elif error_code == 'NoSuchKey':
                logger.error(f"[{request_id}] S3 object not found")
                raise HTTPException(status_code=404, detail="File not found in S3", headers=cors_headers)
            elif error_code == 'AccessDenied':
                logger.error(f"[{request_id}] S3 access denied")
                raise HTTPException(status_code=403, detail="Access denied to S3 resource", headers=cors_headers)
            elif error_code == 'InvalidBucketName':
                logger.error(f"[{request_id}] Invalid S3 bucket name")
                raise HTTPException(status_code=400, detail="Invalid S3 bucket name", headers=cors_headers)
            else:
                logger.error(f"[{request_id}] Unhandled AWS error: {error_code}")
                raise HTTPException(
                    status_code=500, 
                    detail=f"AWS service error: {error_code} - {error_message}", 
                    headers=cors_headers
                )
        except Exception as e:
            logger.error(f"[{request_id}] Unexpected error in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=500, 
                detail="Internal server error",
                headers={
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
                    "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Origin, X-Requested-With, X-Api-Key"
                }
            )
    
    return wrapper

# AWS client factory with retry configuration
class AWSClientFactory:
    _clients = {}
    
    @classmethod
    def get_s3_client(cls):
        if 's3' not in cls._clients:
            cls._clients['s3'] = boto3.client(
                's3',
                config=boto3.session.Config(
                    retries={'max_attempts': 3, 'mode': 'adaptive'},
                    max_pool_connections=50
                )
            )
        return cls._clients['s3']
    
    @classmethod
    def get_glue_client(cls):
        if 'glue' not in cls._clients:
            cls._clients['glue'] = boto3.client(
                'glue',
                config=boto3.session.Config(
                    retries={'max_attempts': 3, 'mode': 'adaptive'}
                )
            )
        return cls._clients['glue']
    
    @classmethod
    def get_secrets_client(cls):
        if 'secretsmanager' not in cls._clients:
            cls._clients['secretsmanager'] = boto3.client(
                'secretsmanager',
                config=boto3.session.Config(
                    retries={'max_attempts': 3, 'mode': 'adaptive'}
                )
            )
        return cls._clients['secretsmanager']

# Utility functions
def parse_s3_path(s3_path: str) -> tuple[str, str]:
    """Parse S3 path into bucket and prefix."""
    if not s3_path.startswith('s3://'):
        raise ValueError("Path must start with 's3://'")
    
    path_parts = s3_path[5:].split('/', 1)
    bucket = path_parts[0]
    prefix = path_parts[1] if len(path_parts) > 1 else ""
    
    return bucket, prefix


def extract_execution_id(execution_dir: str) -> Optional[str]:
    """Extract execution ID from directory name."""
    uuid_pattern = r'([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})'
    uuid_match = re.search(uuid_pattern, execution_dir, re.IGNORECASE)
    
    if uuid_match:
        return uuid_match.group(1)[:8]
    else:
        clean_dir = re.sub(r'[^a-zA-Z0-9]', '', execution_dir)
        return clean_dir[:8] if len(clean_dir) >= 8 else clean_dir

# Rate limiting (simple in-memory implementation)
class RateLimiter:
    def __init__(self, max_requests: int = 100, window_seconds: int = 60):
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self.requests = {}
    
    def is_allowed(self, client_id: str) -> bool:
        now = time.time()
        window_start = now - self.window_seconds
        
        # Clean old requests
        if client_id in self.requests:
            self.requests[client_id] = [
                req_time for req_time in self.requests[client_id] 
                if req_time > window_start
            ]
        else:
            self.requests[client_id] = []
        
        # Check if under limit
        if len(self.requests[client_id]) >= self.max_requests:
            return False
        
        # Add current request
        self.requests[client_id].append(now)
        return True

# Global rate limiter instance
rate_limiter = RateLimiter(
    max_requests=100,
    window_seconds=60
)

def check_rate_limit(request: Request):
    """Check rate limit for request."""
    client_ip = request.client.host if request.client else "unknown"
    if not rate_limiter.is_allowed(client_ip):
        raise HTTPException(status_code=429, detail="Rate limit exceeded")
