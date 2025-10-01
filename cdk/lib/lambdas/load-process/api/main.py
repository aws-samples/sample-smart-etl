import os
import uvicorn
import logging

from starlette.requests import Request
from fastapi.security import HTTPAuthorizationCredentials
from api.utilities.auth import get_current_user
from api.utilities.utils import is_running_on_lambda
from api.schema.user import User

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from mangum import Mangum

# Configure logging
logger = logging.getLogger(__name__)

'''
    Load Process API Main Module:

    -   FastAPI (https://fastapi.tiangolo.com/)  is a modern, fast (high-performance), web framework for building APIs
        with Python based on standard Python type hints
    --  Mangum (https://github.com/jordaneremieff/mangum) allows us to wrap the FastAPI API with a handler that we 
        will package and deploy as a Lambda function in AWS. Then using AWS API Gateway we will route all incoming 
        requests to invoke the lambda and handle the routing internally within our application.
    -   uvicorn (uvicorn.org) is an ASGI (async server gateway interface) compatible web server. It is (simplified) 
        the binding element that handles the web connections from the browser or api client and then allows FastAPI 
        to serve the actual request. FastAPI does not contain any built-in development server, hence the need for Uvicorn. 
        It implements ASGI standards and is lightning fast.
        
    All endpoints have been organized into separate router files:
    - s3_router.py: Handles S3-related endpoints
    - etl_router.py: Handles ETL job endpoints
    - load_router.py: Handles backward compatibility for load endpoints
'''

app = FastAPI(title="Load Process API")

# Add CORS middleware to handle cross-origin requests
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allows all origins
    allow_credentials=True,
    allow_methods=["*"],  # Allows all methods
    allow_headers=["*"],  # Allows all headers
    expose_headers=["*"],
    max_age=600,
)

# Log CORS configuration
logger.info("CORS middleware configured for cross-origin requests")

# Mangum: Adapter for running ASGI apps in AWS Lambda
lambda_handler = Mangum(app)

# FastAPI pre-request process to apply to all http requests going through this handler
@app.middleware("http")
async def add_current_user_to_request(request: Request, call_next):
    # Set a default user for all requests
    request.state.current_user = User(
        id="test_user", name="test_user", groups=[]
    )
    
    # Only try to authenticate if we have an Authorization header
    try:
        if is_running_on_lambda():
            authorization = request.headers.get("Authorization")
            if authorization:  
                token_str = authorization.split(" ")[1]
                token = HTTPAuthorizationCredentials(
                    scheme="Bearer", credentials=token_str
                )
                # Try to get the authenticated user, but don't fail the request if it doesn't work
                try:
                    request.state.current_user = get_current_user(token)
                except Exception as e:
                    logger.warning(f"Authentication failed, using default user: {str(e)}")
                    # Continue with the default user
    except Exception as e:
        logger.warning(f"Middleware authentication error: {str(e)}")
        # Continue with the default user

    # Always proceed with the request, even if authentication fails
    response = await call_next(request)
    
    # Add CORS headers to all responses
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, PUT, DELETE, OPTIONS"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-Requested-With"
    
    return response

# Handle OPTIONS requests for CORS
@app.options("/{full_path:path}")
async def options_handler():
    return JSONResponse(
        content={},
        headers={
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS, PATCH",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept, Origin, X-Requested-With, X-Api-Key",
        }
    )

# Import routers from separate files
from api.routers.s3_router import s3_router
from api.routers.etl_router import etl_router
from api.routers.load_router import load_router


# Include routers
app.include_router(s3_router, prefix="/api/s3", tags=["S3"])
app.include_router(load_router, prefix="/load", tags=["Load"])
app.include_router(etl_router, prefix="/etl", tags=["ETL"])

@app.get("/health")
async def health_check():
    return {"status": "healthy"}

# Permits local (dev) running via uvicorn - ASGI web server implementation
if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8080)
