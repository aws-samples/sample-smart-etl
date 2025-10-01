import os
import uvicorn

from fastapi import FastAPI, APIRouter
from mangum import Mangum
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from starlette.requests import Request
from fastapi.security import HTTPAuthorizationCredentials
from api.utilities.auth import get_current_user
from api.utilities.utils import is_running_on_lambda
from api.schema.user import User
from api.routers import migrations, source, schemas

'''
    API Handler for Chicken Vision Prototype API:

    -   FastAPI (https://fastapi.tiangolo.com/)  is a modern, fast (high-performance), web framework for building APIs
        with Python based on standard Python type hints
    --  Mangum (https://github.com/jordaneremieff/mangum) allows us to wrap the FastAPI API with a handler that we 
        will package and deploy as a Lambda function in AWS. Then using AWS API Gateway we will route all incoming 
        requests to invoke the lambda and handle the routing internally within our application.
    -   uvicorn (uvicorn.org) is an ASGI (async server gateway interface) compatible web server. It is (simplified) 
        the binding element that handles the web connections from the browser or api client and then allows FastAPI 
        to serve the actual request. FastAPI does not contain any built-in development server, hence the need for Uvicorn. 
        It implements ASGI standards and is lightning fast.
'''

SKIP_ASYNC = os.environ.get("SKIP_ASYNC", False)

# FastAPI instance - main api interaction point
app = FastAPI()

# Get origins from environment or use default values
allowed_origins = [
    "http://localhost:5173",  # Local development
    "*"  # Allow all origins
]

# Add frontend origin from environment if present
frontend_origin = os.environ.get("FRONTEND_ORIGIN")
if frontend_origin and frontend_origin not in allowed_origins:
    allowed_origins.append(frontend_origin)

print(f"Configured CORS with allowed origins: {allowed_origins}")

'''app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_origin_regex=r"https://.*\.execute-api\..*\.amazonaws\.com",  # Allow API Gateway URLs
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS", "PATCH"],
    allow_headers=["Content-Type", "Authorization", "Accept", "Origin", "X-Requested-With"],
    expose_headers=["Content-Type", "Content-Length"],
    max_age=86400,  # Cache preflight requests for 24 hours
)'''
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Allows all origins
    allow_credentials=True,
    allow_methods=["*"],  # Allows all methods
    allow_headers=["*"],  # Allows all headers
    expose_headers=["*"],
       max_age=600,
)

# Mangum: Adapter for running ASGI apps in AWS Lambda
mangum_handler = Mangum(app)

def lambda_handler(event, context):
    print(f"[DEBUG] Lambda event: {event}")
    print(f"[DEBUG] Path parameters: {event.get('pathParameters', {})}")
    # print(f"[DEBUG] HTTP method: {event.get('httpMethod')}")
    # print(f"[DEBUG] Resource path: {event.get('resource')}")
    return mangum_handler(event, context)

# FastAPI pre-request process to apply to all http requests going through this handler
@app.middleware("http")
async def add_current_user_to_request(request: Request, call_next):
    print(f"[DEBUG] Request method: {request.method}")
    print(f"[DEBUG] Request URL: {request.url}")
    # print(f"[DEBUG] Request path: {request.url.path}")
    # print(f"[DEBUG] Request headers: {dict(request.headers)}")
    
    # Don't read request body in middleware as it consumes the stream
    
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

    print(f"[DEBUG] About to call next middleware/handler")
    response = await call_next(request)
    print(f"[DEBUG] Response status: {response.status_code}")
    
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
            "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Requested-With",
        }
    )

# Testing api is up endpoint and validating authenticated user by returning a hello current user
@app.get("/hello")
def get_hello_world(request: Request):
    current_user: User = request.state.current_user
    return JSONResponse({ "hello": current_user.name})

# Debug endpoint to see what path is received
@app.get("/debug/{full_path:path}")
async def debug_path(full_path: str, request: Request):
    return JSONResponse({
        "received_path": full_path,
        "full_url": str(request.url),
        "method": request.method,
        "headers": dict(request.headers)
    })

# Define the routers...
app.include_router(migrations.router, prefix="/migrations", tags=["migrations"])
app.include_router(schemas.router, prefix="/schemas", tags=["schemas"])

# Permits local (dev) running via uvicorn - ASGI web server implementation
if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=8080)
