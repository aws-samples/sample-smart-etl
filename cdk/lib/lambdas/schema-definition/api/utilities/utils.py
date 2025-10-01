"""
Utility functions for the Schema Definition Lambda
"""

import logging
from typing import Dict, Any, Optional
from functools import wraps
from fastapi import HTTPException, Request, status
import json

logger = logging.getLogger(__name__)

def get_current_user(request: Request = None) -> str:
    """
    Extract the current user ID from IAM authentication context
    API Gateway passes IAM user identity in the request context
    """
    try:
        # In Lambda proxy integration, the event is available through the request state
        event = getattr(request, 'scope', {}).get('aws.event', {}) if request else {}
        
        # With IAM authentication, user identity comes from requestContext.identity
        request_context = event.get('requestContext', {})
        identity = request_context.get('identity', {})
        
        # For Cognito Identity Pool + IAM, the user ID is in cognitoIdentityId
        user_id = identity.get('cognitoIdentityId')
        
        # Fallback to userArn or other identity fields if available
        if not user_id:
            user_arn = identity.get('userArn', '')
            if user_arn:
                # Extract user ID from ARN if possible
                # Format: arn:aws:sts::account:assumed-role/role-name/cognito_identity_id
                parts = user_arn.split('/')
                if len(parts) > 1:
                    user_id = parts[-1]  # Last part is usually the identity ID
        
        # Development fallback
        if not user_id and request:
            user_id = request.headers.get("X-User-ID", "dev-user")
            logger.info(f"Using fallback user ID: {user_id}")
        
        if not user_id:
            logger.warning("No user ID found in IAM context")
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required - no user ID found"
            )
        
        logger.debug(f"Authenticated user: {user_id}")
        return user_id
        
    except Exception as e:
        logger.error(f"Authentication error: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required"
        )

def extract_user_from_event(event: Dict[str, Any]) -> Optional[str]:
    """
    Alternative method to extract user ID directly from Lambda event
    Used for dependency injection in FastAPI endpoints
    """
    try:
        request_context = event.get('requestContext', {})
        authorizer = request_context.get('authorizer', {})
        claims = authorizer.get('claims', {})
        return claims.get('sub')
    except Exception:
        return None

def handle_errors(func):
    """
    Decorator for handling common errors in API endpoints
    """
    @wraps(func)
    async def wrapper(*args, **kwargs):
        try:
            return await func(*args, **kwargs)
        except HTTPException:
            # Re-raise HTTP exceptions as-is
            raise
        except ValueError as e:
            logger.warning(f"Validation error in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(e)
            )
        except Exception as e:
            logger.error(f"Unexpected error in {func.__name__}: {str(e)}")
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="An unexpected error occurred"
            )
    return wrapper

def create_error_response(status_code: int, message: str, details: Optional[Dict] = None) -> Dict[str, Any]:
    """
    Create standardized error response
    """
    response = {
        "error": {
            "message": message,
            "status_code": status_code
        }
    }
    
    if details:
        response["error"]["details"] = details
    
    return response

def create_success_response(data: Any, message: Optional[str] = None) -> Dict[str, Any]:
    """
    Create standardized success response
    """
    response = {"data": data}
    
    if message:
        response["message"] = message
    
    return response

def validate_uuid(uuid_string: str) -> bool:
    """
    Validate if a string is a valid UUID
    """
    try:
        import uuid
        uuid.UUID(uuid_string)
        return True
    except ValueError:
        return False

def sanitize_string(input_string: str, max_length: int = 200) -> str:
    """
    Sanitize input strings for safe processing
    """
    if not input_string:
        return ""
    
    # Strip whitespace and limit length
    sanitized = input_string.strip()[:max_length]
    
    # Remove any potentially harmful characters
    sanitized = ''.join(char for char in sanitized if char.isprintable())
    
    return sanitized

def format_datetime_for_api(dt) -> str:
    """
    Format datetime objects for API responses
    """
    if hasattr(dt, 'isoformat'):
        return dt.isoformat()
    return str(dt)

class APIError(Exception):
    """
    Custom exception for API errors
    """
    def __init__(self, message: str, status_code: int = 500, details: Optional[Dict] = None):
        self.message = message
        self.status_code = status_code
        self.details = details or {}
        super().__init__(self.message)

def log_api_call(endpoint: str, user_id: str, method: str, success: bool = True, error: Optional[str] = None):
    """
    Log API calls for monitoring and debugging
    """
    log_data = {
        "endpoint": endpoint,
        "user_id": user_id,
        "method": method,
        "success": success
    }
    
    if error:
        log_data["error"] = error
    
    if success:
        logger.info(f"API call successful: {json.dumps(log_data)}")
    else:
        logger.error(f"API call failed: {json.dumps(log_data)}")

def get_cors_headers(stage: str = "dev") -> Dict[str, str]:
    """
    Get appropriate CORS headers based on stage
    """
    if stage == "prod":
        return {
            "Access-Control-Allow-Origin": f"https://{stage}-etl-frontend.your-domain.com",
            "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key",
            "Access-Control-Allow-Credentials": "true",
        }
    else:
        return {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Api-Key",
            "Access-Control-Allow-Credentials": "true",
        }

def create_lambda_response(status_code: int, body: Any, headers: Optional[Dict] = None) -> Dict[str, Any]:
    """
    Create properly formatted Lambda response for API Gateway
    """
    response = {
        "statusCode": status_code,
        "headers": headers or get_cors_headers(),
        "body": json.dumps(body) if not isinstance(body, str) else body
    }
    
    return response

# Middleware for dependency injection in FastAPI
async def get_current_user_dependency(request: Request) -> str:
    """
    FastAPI dependency for getting current user
    This works with the Lambda proxy integration
    """
    # Get the Lambda event from the request scope
    event = request.scope.get('aws.event', {})
    
    # Extract user ID from the event
    user_id = extract_user_from_event(event)
    
    if not user_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required"
        )
    
    return user_id

# Custom dependency that works with Mangum
def get_current_user_from_context():
    """
    Dependency factory that works with Mangum Lambda integration
    """
    def _get_user(request: Request) -> str:
        # Try to get user from Lambda event context
        if hasattr(request.state, 'aws_event'):
            event = request.state.aws_event
        else:
            # Fallback: try to get from scope
            event = request.scope.get('aws', {}).get('event', {})
        
        if event:
            user_id = extract_user_from_event(event)
            if user_id:
                return user_id
        
        # If we can't get from event, try to extract from headers (development mode)
        auth_header = request.headers.get('authorization', '')
        if auth_header.startswith('Bearer '):
            # In development, you might want to decode the JWT token here
            # For now, we'll use a mock user ID
            return "dev-user-123"
        
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required"
        )
    
    return _get_user
