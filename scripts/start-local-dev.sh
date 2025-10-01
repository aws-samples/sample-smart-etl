#!/bin/bash

# Start Services

set -e  # Exit on any error

# Parse command line arguments
REBUILD=false
REBUILD_INFRA=false

while [[ $# -gt 0 ]]; do
    case $1 in
        --rebuild)
            REBUILD=true
            shift
            ;;
        --rebuild-all)
            REBUILD=true
            REBUILD_INFRA=true
            shift
            ;;
        -h|--help)
            echo "Usage: $0 [options]"
            echo ""
            echo "Options:"
            echo "  --rebuild        Rebuild only service containers (preserves LocalStack data)"
            echo "  --rebuild-all    Rebuild all containers including infrastructure (clears data)"
            echo "  -h, --help       Show this help message"
            echo ""
            echo "💡 Tip: Use --rebuild to rebuild services while preserving your data!"
            exit 0
            ;;
        *)
            echo "Unknown option: $1"
            echo "Use -h or --help for usage information"
            exit 1
            ;;
    esac
done

if [ "$REBUILD_INFRA" = true ]; then
    echo "🔨 Rebuilding all containers including infrastructure (will clear data)..."
elif [ "$REBUILD" = true ]; then
    echo "🔨 Rebuilding service containers (preserving LocalStack data)..."
else
    echo "🚀 Starting A2A ETL Code Generation System..."
fi
echo ""

# Load centralized environment variables
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="$PROJECT_ROOT/.env"

if [ ! -f "$ENV_FILE" ]; then
    echo "❌ Environment file not found at: $ENV_FILE"
    echo "Please ensure the centralized .env file exists at the project root"
    exit 1
fi

# Preserve real AWS credentials before loading .env (code generation needs real credentials for Bedrock)
REAL_AWS_ACCESS_KEY_ID="$AWS_ACCESS_KEY_ID"
REAL_AWS_SECRET_ACCESS_KEY="$AWS_SECRET_ACCESS_KEY" 
REAL_AWS_SESSION_TOKEN="$AWS_SESSION_TOKEN"

echo "📋 Loading centralized environment variables from: $ENV_FILE"
set -a  # Automatically export all variables
source "$ENV_FILE"
set +a  # Stop auto-export

# Restore real AWS credentials (override the dummy LocalStack ones for code generation service)
if [ -n "$REAL_AWS_ACCESS_KEY_ID" ]; then
    export AWS_ACCESS_KEY_ID="$REAL_AWS_ACCESS_KEY_ID"
    export AWS_SECRET_ACCESS_KEY="$REAL_AWS_SECRET_ACCESS_KEY"
    export AWS_SESSION_TOKEN="$REAL_AWS_SESSION_TOKEN"
    echo "✅ Environment variables loaded successfully (real AWS credentials preserved for Bedrock)"
else
    echo "⚠️  Environment variables loaded (using LocalStack dummy credentials)"
fi

# Check if AWS credentials are available
if [ -z "$AWS_ACCESS_KEY_ID" ] || [ -z "$AWS_SECRET_ACCESS_KEY" ]; then
    echo "❌ AWS credentials not found!"
    echo "Please set AWS credentials before starting:"
    echo ""
    echo "# For temporary credentials:"
    echo "export AWS_ACCESS_KEY_ID=your_key"
    echo "export AWS_SECRET_ACCESS_KEY=your_secret"
    echo "export AWS_SESSION_TOKEN=your_token"
    echo "export AWS_DEFAULT_REGION=us-east-1"
    echo ""
    echo "# Or run: aws configure"
    exit 1
fi

echo "✅ AWS credentials found"
echo "Region: ${AWS_DEFAULT_REGION:-us-east-1}"
echo ""

# Function to check if service is ready by testing port connectivity
check_service() {
    local service_name=$1
    local host=$2
    local port=$3
    local max_attempts=30
    local attempt=1
    
    echo "⏳ Waiting for $service_name to be ready..."
    
    while [ $attempt -le $max_attempts ]; do
        if nc -z "$host" "$port" 2>/dev/null || timeout 1 bash -c "</dev/tcp/$host/$port" 2>/dev/null; then
            echo "✅ $service_name is ready!"
            return 0
        fi
        
        echo "   Attempt $attempt/$max_attempts - waiting..."
        sleep 2
        attempt=$((attempt + 1))
    done
    
    echo "❌ $service_name failed to start within expected time"
    return 1
}

# Function to check HTTP endpoints (for services that have them)
check_http_service() {
    local service_name=$1
    local url=$2
    local max_attempts=30
    local attempt=1
    
    echo "⏳ Waiting for $service_name to be ready..."
    
    while [ $attempt -le $max_attempts ]; do
        if curl -f -s "$url" > /dev/null 2>&1; then
            echo "✅ $service_name is ready!"
            return 0
        fi
        
        echo "   Attempt $attempt/$max_attempts - waiting..."
        sleep 2
        attempt=$((attempt + 1))
    done
    
    echo "❌ $service_name failed to start within expected time"
    return 1
}

# Start shared infrastructure services (LocalStack, DynamoDB Admin, S3 Browser)
echo "📦 Starting shared infrastructure..."
if [ "$REBUILD_INFRA" = true ]; then
    echo "   🔨 Rebuilding infrastructure containers (will clear persisted data)..."
    echo "   ⚠️  This will remove all LocalStack data including DynamoDB tables and S3 objects"
    
    # Stop all individual services first to free up the shared network
    echo "   🛑 Stopping all individual services..."
    (cd cdk/lib/lambdas/schema-definition && docker-compose down) 2>/dev/null || true
    (cd cdk/lib/lambdas/mappings && docker-compose down) 2>/dev/null || true
    (cd cdk/lib/lambdas/source-data && docker-compose down) 2>/dev/null || true
    (cd cdk/lib/lambdas/migrations && docker-compose down) 2>/dev/null || true
    (cd cdk/lib/docker/code-generation && docker-compose down) 2>/dev/null || true
    
    # Now stop infrastructure 
    docker-compose down --remove-orphans --volumes
    docker volume rm etl-localstack-data 2>/dev/null || echo "   Volume already removed or doesn't exist"
    docker-compose build --no-cache
    docker-compose up -d
else
    echo "   ✅ Using existing infrastructure (preserving data)..."
    docker-compose up -d
fi

# Wait for LocalStack to be ready
check_http_service "LocalStack" "http://localhost:4566/_localstack/health"

# Wait for LocalStack to fully restore persisted data
echo "⏳ Waiting for LocalStack to restore persisted DynamoDB tables..."
wait_for_dynamodb_table() {
    local table_name=$1
    local max_attempts=30
    local attempt=1
    
    echo "   Checking table: $table_name"
    
    while [ $attempt -le $max_attempts ]; do
        if aws dynamodb describe-table \
            --table-name "$table_name" \
            --endpoint-url http://localhost:4566 \
            --region us-east-1 \
            --output json > /dev/null 2>&1; then
            echo "   ✅ Table $table_name is ready!"
            return 0
        fi
        
        echo "   Attempt $attempt/$max_attempts - waiting for table $table_name..."
        sleep 2
        attempt=$((attempt + 1))
    done
    
    echo "   ❌ Table $table_name not available, but continuing..."
    return 1
}

# Wait for all critical tables to be available
wait_for_dynamodb_table "SmartetlProto-SchemasTable"
wait_for_dynamodb_table "SmartetlProto-EtlStatusTable"
wait_for_dynamodb_table "SmartetlProto-SourceDataAnalysisProcessing"
wait_for_dynamodb_table "SmartetlProto-CodeGeneration"

echo ""
echo "📋 Starting Lambda API Services..."

# Start schema services
cd cdk/lib/lambdas/schema-definition
if [ "$REBUILD" = true ]; then
    docker-compose up -d --build
else
    docker-compose up -d
fi

# Wait for Schema API to be ready (uses /health endpoint) 
check_http_service "Schema API" "http://localhost:8000/health"

# Go back to project root and start mappings service
cd ../../../..

# Start mappings services
cd cdk/lib/lambdas/mappings
if [ "$REBUILD" = true ]; then
    docker-compose up -d --build
else
    docker-compose up -d
fi

# Wait for Mappings API to be ready
check_http_service "Mappings API" "http://localhost:8003/hello"

# Go back to project root and start source-data service
cd ../../../..

# Start source-data services
cd cdk/lib/lambdas/source-data
if [ "$REBUILD" = true ]; then
    docker-compose up -d --build
else
    docker-compose up -d
fi

# Wait for Source Data API to be ready
check_http_service "Source Data API" "http://localhost:8004/hello"

# Go back to project root and start migrations service
cd ../../../..

# Start migrations services
cd cdk/lib/lambdas/migrations
if [ "$REBUILD" = true ]; then
    docker-compose up -d --build
else
    docker-compose up -d
fi

# Wait for Migrations API to be ready
check_http_service "Migrations API" "http://localhost:8005/hello"

# Go back to project root
cd ../../../..

echo ""
echo "🤖 Starting Agents as Tools Code Generation services..."

# Start Agents as Tools code generation services
cd cdk/lib/docker/code-generation
if [ "$REBUILD" = true ]; then
    docker-compose up -d --build
else
    docker-compose up -d
fi

# Wait for Agents as Tools services to be ready (they have health endpoints)
check_http_service "Orchestrator" "http://localhost:8010/health"
check_http_service "API" "http://localhost:8006/health"

# Go back to project root
cd ../../../..

echo ""
echo "🔧 Starting Code Execution services..."

# Start Code Execution services
cd cdk/lib/docker/code-execution
if [ "$REBUILD" = true ]; then
    docker-compose up -d --build
else
    docker-compose up -d
fi

# Wait for Code Execution services to be ready
check_http_service "Execution API" "http://localhost:8007/health"
check_http_service "Pandas Executor" "http://localhost:8011/health"
check_http_service "AI Assistant" "http://localhost:8012/health"

# Go back to project root
cd ../../../..

echo ""
echo "🎉 All services are running!"
echo ""
echo "📋 Service URLs:"
echo "├── Lambda Services:"
echo "│   ├── Schema API:       http://localhost:8000"
echo "│   ├── Mappings API:     http://localhost:8003" 
echo "│   ├── Source Data API:  http://localhost:8004"
echo "│   └── Migrations API:   http://localhost:8005"
echo "├── Code Generation Services:"
echo "│   ├── API Service:      http://localhost:8006"
echo "│   ├── Orchestrator:     http://localhost:8010"
echo "│   ├── API Health:       http://localhost:8006/health"
echo "│   ├── Orchestrator Health: http://localhost:8010/health"
echo "│   └── API Documentation: http://localhost:8006/docs"
echo "├── Code Execution Services:"
echo "│   ├── Execution API:    http://localhost:8007"
echo "│   ├── Pandas Executor:  http://localhost:8011"
echo "│   ├── AI Assistant:     http://localhost:8012"
echo "│   ├── API Health:       http://localhost:8007/health"
echo "│   └── API Documentation: http://localhost:8007/docs"
echo "├── Infrastructure:"
echo "│   ├── LocalStack:       http://localhost:4566"
echo "│   ├── DynamoDB Admin:   http://localhost:8001"
echo "│   └── S3 Browser:       http://localhost:8002"
echo "└── Frontend:             http://localhost:5173"
echo ""
echo ""
