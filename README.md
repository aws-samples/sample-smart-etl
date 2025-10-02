# ANZ AWS Prototyping Smart ETL - GenAI ETL Assisted and Tranformation Code Generation

A comprehensive ETL (Extract, Transform, Load) code generation sample that uses generative AI to aid in data mappings and to automatically create pandas-based data transformation code. The system includes a modern React frontend, multiple microservices, and supports both local development with the use of LocalStack as well as AWS cloud deployment via CDK.

## 📋 Prerequisites

- Node.js 20+ and npm
- Docker and Docker Compose
- AWS CLI configured with credentials
- TypeScript
- Git

## Database (ETL - LOAD)

This project uses a demonstratable Amazon RDS (MariaDB) for an example of integrating the Load of ETL to an RDBMS. As charges for RDS are always incurring charges for the EC2 underlying instances being used the creation of this sample database has been commented out
within the **_cdk/lib/load-stack.ts_** CDK Stack (uncomment where specified if you wish to include it). Without the deployed database the "Load" to database functionality of the sample will not function fully (as there is not database to load to).

Note: you will still be able to download the transformed data as .csv's or preview the transformed data.

## Bedrock Model Access and Token configurations

Ensure the AWS account you are deploying to has access to the model and client region configured in **_(cdk/common/constants.ts)_**. See this configuration file for Bedrock Model configuration options.

## 🚀 Quick Start

### 1. Install and Build Website

```bash
# Navigate to website directory
cd website

# Install dependencies
npm install

# Build the website (optional, for production)
npm run build
```

### 2. Install and Build CDK

```bash
# Navigate to CDK directory
cd cdk

# Install dependencies
npm install

# Build the CDK project
npm run build

```

### 3. Deploy CDK

```bash
# From the cdk directory
cd cdk

# Bootstrap CDK (first time only)
npx cdk bootstrap

# Deploy all stacks
npx cdk deploy --require-approval never --all

```

## 🧪 Local Development & Testing

### Environment Setup

The local development environment uses environment variables to configure all services consistently across Docker containers.

#### 1. Backend Services Configuration

```bash
# Copy the environment template to create your local environment
cp .env.template .env

# Edit .env file with your specific configuration
# Most default values work for local development
```

#### 2. Frontend Configuration

```bash
# Navigate to website directory
cd website

# Copy the frontend environment template
cp .env.example .env.local

# Edit .env.local with your frontend-specific settings
```

### Starting Local Development Environment

#### Start Backend Services

The `start-local-dev.sh` script orchestrates all backend services:

```bash
# Start all services (recommended)
./scripts/start-local-dev.sh

# Rebuild service containers (preserves LocalStack data)
./scripts/start-local-dev.sh --rebuild

# Rebuild all containers including infrastructure (clears data)
./scripts/start-local-dev.sh --rebuild-all

# Show help
./scripts/start-local-dev.sh --help
```

#### Create Cognito User(s) in the User Pool

Once the Infrastructure is deployed an Amazon Cognito User Pool namedd 'smartetlproto--user-pool' will exist, create a user so as you'll be able to login and utilize the front end UI.

Make sure to enter a valid user name, email address (verify checkbox).

#### Log into the Front End Website (UI)

Obtain the CloudFrontUrl output from the deployed (CDK) SmartetlProto-FrontendStack stack.
Use this URL to access the front end website and login with the user created in the previous step.

#### Start Frontend Development Server

```bash
# In a separate terminal, navigate to website directory
cd website

# Start the development server
npm run dev
```

The frontend will be available at: http://localhost:5173

### 🔧 How Local Environment Mimics AWS Deployment

#### Lambda Functions → Docker Containers

- Each Lambda function (schema-definition, mappings, source-data, migrations) runs as a separate Docker container
- Environment variables are passed through Docker Compose from the centralized `.env` file
- Services communicate over the shared `etl-network` Docker network
- FastAPI applications simulate AWS Lambda runtime environment

#### ECS Services → Multi-Container Applications

- Code generation services (orchestrator, API) run as ECS-like multi-container applications
- Code execution services (executor, AI assistant) simulate isolated task execution
- Resource limits and networking mirror ECS task configurations

#### AWS Services → LocalStack

- **DynamoDB**: Tables created and managed locally with persistence
- **S3**: Buckets and objects stored locally with LocalStack
- **IAM**: Basic authentication simulation
- **API Gateway**: Direct HTTP access to containerized services

#### Environment Variable Propagation

The system uses a hierarchical environment variable strategy:

1. **Root `.env`**: Contains all infrastructure and service configurations
2. **Service-specific**: Each docker-compose.yml inherits from root environment
3. **Frontend `.env.local`**: Contains browser-accessible configuration only

```bash
# Flow: .env → scripts/start-local-dev.sh → docker-compose.yml → containers
Root .env ──→ start-local-dev.sh ──→ Docker Compose ──→ Service Containers
```

## 🌐 Service URLs (Local Development)

Once all services are running, you can access:

### 📋 Lambda Services

- **Schema API**: http://localhost:8000
- **Mappings API**: http://localhost:8003
- **Source Data API**: http://localhost:8004
- **Migrations API**: http://localhost:8005

### 🤖 Code Generation Services

- **API Service**: http://localhost:8006
- **Orchestrator**: http://localhost:8010
- **API Documentation**: http://localhost:8006/docs
- **Health Checks**: http://localhost:8006/health

### 🔧 Code Execution Services

- **Execution API**: http://localhost:8007
- **Pandas Executor**: http://localhost:8011
- **AI Assistant**: http://localhost:8012
- **API Documentation**: http://localhost:8007/docs

### 🏗️ Infrastructure

- **LocalStack**: http://localhost:4566
- **DynamoDB Admin**: http://localhost:8001
- **S3 Browser**: http://localhost:8002

### 🖥️ Frontend

- **Web Application**: http://localhost:5173

## 📊 Environment Variables Reference

### Root Environment Variables (`.env`)

#### AWS Configuration

```bash
AWS_REGION=us-east-1                    # AWS region for all services
AWS_ACCESS_KEY_ID=test                  # LocalStack test credentials
AWS_SECRET_ACCESS_KEY=test              # LocalStack test credentials
AWS_ENDPOINT_URL=http://localstack:4566 # LocalStack endpoint (container network)
```

#### Application Resources

```bash
ETL_BUCKET_NAME=smartetlproto-etlbucket           # S3 bucket for ETL data
SCHEMA_BUCKET=smartetlproto-schemasbucket         # S3 bucket for schemas
CODE_EXECUTION_TABLE=SmartetlProto-CodeExecution # DynamoDB execution tracking
CODE_GEN_TABLE=SmartetlProto-CodeGeneration      # DynamoDB code generation
EXECUTION_METADATA_TABLE=SmartetlProto-ExecutionMetadata # DynamoDB metadata
```

#### Service Configuration

```bash
STAGE=dev                              # Deployment stage
BYPASS_AUTH=true                       # Skip authentication in development
ENABLE_GENAI=true                      # Enable AI code generation features
FRONTEND_URL=http://localhost:5173     # Frontend application URL
```

### Frontend Environment Variables (`.env.local`)

```bash
VITE_APP_BYPASS_AUTH=true                      # Skip authentication
VITE_APP_API_ENDPOINT=http://localhost:8000    # Backend API endpoint
VITE_APP_REGION=us-east-1                      # AWS region
VITE_APP_AWS_ENDPOINT=http://localhost:4566    # LocalStack endpoint (browser)
```

## 🔍 Environment Variable Usage Verification

All environment variables are properly configured and used consistently:

### ✅ Properly Configured Services

1. **LocalStack**: Uses environment variables for AWS credentials and region
2. **Schema Definition Service**: Inherits all AWS and application config from root `.env`
3. **Code Generation Services**: Use environment-based configuration for AWS resources
4. **Code Execution Services**: Environment-aware deployment context detection
5. **Frontend**: Uses prefixed `VITE_APP_*` variables for browser security

### 🔧 Docker Compose Configuration

Each service properly inherits environment variables:

```yaml
# Example from schema-definition service
environment:
  - STAGE=${STAGE}
  - AWS_REGION=${AWS_REGION}
  - AWS_ACCESS_KEY_ID=${AWS_ACCESS_KEY_ID}
  - DYNAMODB_TABLE=${DYNAMODB_TABLE}
  - S3_BUCKET=${SCHEMA_BUCKET}
```

### 🚨 No Hard-Coded Values

The system correctly avoids hard-coded configurations:

- All service endpoints use environment variables
- AWS resource names are configurable
- Port assignments are environment-controlled
- Authentication settings are environment-based

## 🐛 Troubleshooting

### Common Issues

1. **LocalStack Connection Errors**

   ```bash
   # Ensure LocalStack is running
   docker-compose ps

   # Check LocalStack health
   curl http://localhost:4566/_localstack/health
   ```

2. **Environment Variables Not Loading**

   ```bash
   # Verify .env file exists and is properly formatted
   cat .env

   # Check if variables are being passed to containers
   docker-compose config
   ```

3. **Service Startup Issues**

   ```bash
   # View service logs
   docker-compose logs [service-name]

   # Rebuild specific service
   cd cdk/lib/[service-directory]
   docker-compose up -d --build
   ```

4. **Frontend API Connection Issues**

   ```bash
   # Verify frontend environment
   cat website/.env.local

   # Check if backend services are accessible
   curl http://localhost:8000/health
   ```

### Reset Environment

```bash
# Stop all services and clear data
./scripts/start-local-dev.sh --rebuild-all

# Or manually clean up
docker-compose down --volumes --remove-orphans
docker system prune -f
```

## 📚 Additional Resources

- **Design Documents**: See `design/` directory for architecture details
- **LocalStack Configuration**: See `localstack/init-aws.sh` for resource setup
- **Working Example**: See `examples/basic/` directory for a walkthrough example

## 🤝 Development Workflow

1. **Start Infrastructure**: `./scripts/start-local-dev.sh`
2. **Start Frontend**: `cd website && npm run dev`
3. **Make Changes**: Edit code with hot-reload enabled
4. **Test Changes**: Use service endpoints and web interface
5. **Deploy**: Use CDK for AWS deployment when ready

---
