# Schema Definition FastAPI Lambda (Docker)

This is a Docker-based FastAPI Lambda function for managing ETL schema definitions with AWS Cognito authentication.

## Architecture

- **FastAPI**: Modern Python web framework for building APIs
- **Mangum**: ASGI adapter for running FastAPI in AWS Lambda
- **Docker Container**: Containerized deployment with AWS Lambda Container Image support
- **Pydantic**: Type validation and serialization
- **AWS Services**: DynamoDB, S3, Cognito integration

## Local Development

### Prerequisites
- Docker and Docker Compose
- AWS CLI configured
- Python 3.11+ (optional, for development outside Docker)

### Development Server (FastAPI)

Run the FastAPI development server with hot reload:

```bash
# Start the development server
docker-compose up schema-api

# Or build and run manually
docker build --target development -t schema-api-dev .
docker run -p 8000:8000 --env-file .env schema-api-dev
```

Access the API at: `http://localhost:8000`
- Interactive API docs: `http://localhost:8000/docs`
- ReDoc documentation: `http://localhost:8000/redoc`

### Lambda Runtime Interface Emulator (RIE)

Test the Lambda function locally using AWS Lambda RIE:

```bash
# Start Lambda RIE
docker-compose up lambda-rie

# Test with curl
curl -XPOST "http://localhost:9000/2015-03-31/functions/function/invocations" \
  -d '{"httpMethod":"GET","path":"/health","headers":{}}'
```

### Local AWS Services

Start local AWS services for development:

```bash
# Start all services
docker-compose up

# Or start specific services
docker-compose up dynamodb-local localstack
```

- **DynamoDB Local**: `http://localhost:8001`
- **LocalStack (S3)**: `http://localhost:4566`

## Environment Variables

Create a `.env` file in the lambda directory:

```bash
# AWS Configuration
AWS_REGION=us-east-1
AWS_ACCESS_KEY_ID=your-access-key
AWS_SECRET_ACCESS_KEY=your-secret-key

# Application Configuration
DYNAMODB_TABLE=etl-schemas-dev
S3_BUCKET=etl-schemas-dev-bucket
STAGE=dev

# Local Development (optional)
DYNAMODB_ENDPOINT=http://dynamodb-local:8000
S3_ENDPOINT=http://localstack:4566
```

## API Endpoints

### Schema Management
- `GET /api/v1/schemas` - List user schemas
- `POST /api/v1/schemas` - Create new schema
- `GET /api/v1/schemas/{id}` - Get specific schema
- `PUT /api/v1/schemas/{id}` - Update schema
- `DELETE /api/v1/schemas/{id}` - Delete schema
- `GET /api/v1/schemas/{id}/export` - Export schema as YAML

### Table Operations
- `POST /api/v1/schemas/{id}/tables` - Add table to schema
- `PUT /api/v1/schemas/{id}/tables/{table_id}` - Update table
- `DELETE /api/v1/schemas/{id}/tables/{table_id}` - Delete table

### Column Operations
- `POST /api/v1/schemas/{id}/tables/{table_id}/columns` - Add column
- `PUT /api/v1/schemas/{id}/tables/{table_id}/columns/{column_id}` - Update column
- `DELETE /api/v1/schemas/{id}/tables/{table_id}/columns/{column_id}` - Delete column

### Utility Endpoints
- `POST /api/v1/schemas/{id}/validate` - Validate schema
- `PUT /api/v1/schemas/{id}/processing-order` - Set table processing order
- `GET /health` - Health check

## Authentication

All API endpoints (except `/health`) require AWS Cognito JWT authentication:

```bash
# Example with Authorization header
curl -H "Authorization: Bearer <jwt-token>" \
     http://localhost:8000/api/v1/schemas
```

## Development Workflow

### 1. Local Development
```bash
# Start development environment
docker-compose up -d

# View logs
docker-compose logs -f schema-api

# Stop services
docker-compose down
```

### 2. Testing Lambda Function
```bash
# Build and run Lambda container
docker-compose up lambda-rie

# Test Lambda invocation
curl -XPOST "http://localhost:9000/2015-03-31/functions/function/invocations" \
  -d '{
    "httpMethod": "GET",
    "path": "/health",
    "headers": {},
    "requestContext": {
      "authorizer": {
        "claims": {
          "sub": "test-user-123"
        }
      }
    }
  }'
```

### 3. Deploy to AWS
```bash
# From the CDK directory
cd ../../cdk
cdk deploy --all
```

## File Structure

```
lambda/schema-definition/
├── Dockerfile              # Multi-stage Docker build
├── docker-compose.yml      # Local development services
├── .dockerignore          # Docker build context exclusions
├── requirements.txt       # Python dependencies
├── main.py               # FastAPI application entry point
├── models.py             # Pydantic models
├── schema_service.py     # Business logic
├── utils.py              # Utility functions
└── README.md             # This file
```

## Docker Stages

- **base**: Common base with dependencies
- **production**: Optimized for AWS Lambda deployment
- **development**: Includes development tools and hot reload

## Troubleshooting

### Common Issues

1. **Permission Errors**: Ensure AWS credentials are properly configured
2. **Port Conflicts**: Check if ports 8000, 8001, 4566, 9000 are available
3. **Docker Build Issues**: Clear Docker cache with `docker system prune`

### Debugging

```bash
# View container logs
docker-compose logs schema-api

# Execute commands in container
docker-compose exec schema-api bash

# Check container health
docker-compose ps
```

### Environment Issues

```bash
# Validate environment variables
docker-compose config

# Test AWS connectivity
docker-compose exec schema-api aws sts get-caller-identity
```

## Performance Considerations

- **Memory**: Container uses 1024MB for optimal performance
- **Cold Start**: ~2-3 seconds for container initialization
- **Image Size**: Optimized multi-stage build reduces image size
- **Caching**: Dependencies cached in Docker layers for faster builds

## Security

- JWT token validation through AWS Cognito
- User-scoped data access (schemas isolated by user ID)
- IAM roles with least privilege access
- Environment variable encryption in AWS Lambda
- CORS configured for specific origins in production
