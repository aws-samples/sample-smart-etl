#!/bin/bash

set -e

echo "🚀 Initializing LocalStack AWS resources..."

# Wait for LocalStack to be fully ready
echo "⏳ Waiting for LocalStack to be ready..."
while ! curl -s http://localhost:4566/health > /dev/null; do
    sleep 2
done
echo "✅ LocalStack is ready!"

# Set AWS CLI to use LocalStack (using environment variables from centralized .env)
export AWS_ACCESS_KEY_ID=${AWS_ACCESS_KEY_ID:-test}
export AWS_SECRET_ACCESS_KEY=${AWS_SECRET_ACCESS_KEY:-test}
export AWS_DEFAULT_REGION=${AWS_DEFAULT_REGION:-us-east-1}
export AWS_ENDPOINT_URL=${AWS_ENDPOINT_URL:-http://localhost:4566}

echo "📋 Creating DynamoDB tables..."

# ETL Status Table (matches BaseStack CDK naming)
aws dynamodb create-table \
    --table-name SmartetlProto-EtlStatusTable \
    --attribute-definitions \
        AttributeName=id,AttributeType=S \
        AttributeName=created,AttributeType=S \
        AttributeName=owner,AttributeType=S \
        AttributeName=status,AttributeType=S \
    --key-schema \
        AttributeName=id,KeyType=HASH \
        AttributeName=created,KeyType=RANGE \
    --global-secondary-indexes \
        'IndexName=OwnerStatusIndex,KeySchema=[{AttributeName=owner,KeyType=HASH},{AttributeName=status,KeyType=RANGE}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Schemas Table (matches SchemaDefinitionStack CDK naming)
aws dynamodb create-table \
    --table-name SmartetlProto-SchemasTable \
    --attribute-definitions \
        AttributeName=user_id,AttributeType=S \
        AttributeName=schema_id,AttributeType=S \
    --key-schema \
        AttributeName=user_id,KeyType=HASH \
        AttributeName=schema_id,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Source Data Analysis Processing Table (matches SourceDataStack CDK naming)
aws dynamodb create-table \
    --table-name SmartetlProto-SourceDataAnalysisProcessing \
    --attribute-definitions \
        AttributeName=file_id,AttributeType=S \
        AttributeName=migration_id,AttributeType=S \
    --key-schema \
        AttributeName=file_id,KeyType=HASH \
        AttributeName=migration_id,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# AI Analysis Jobs Table (tracks AI analysis job status)
aws dynamodb create-table \
    --table-name SmartetlProto-AIAnalysisJobs \
    --attribute-definitions \
        AttributeName=job_id,AttributeType=S \
    --key-schema \
        AttributeName=job_id,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Mapping Jobs Table (tracks mapping job status)
aws dynamodb create-table \
    --table-name SmartetlProto-MappingJobs \
    --attribute-definitions \
        AttributeName=job_id,AttributeType=S \
    --key-schema \
        AttributeName=job_id,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Code Generation Table (dedicated table for code generation jobs)
aws dynamodb create-table \
    --table-name SmartetlProto-CodeGeneration \
    --attribute-definitions \
        AttributeName=job_id,AttributeType=S \
        AttributeName=status,AttributeType=S \
    --key-schema \
        AttributeName=job_id,KeyType=HASH \
    --global-secondary-indexes \
        'IndexName=StatusIndex,KeySchema=[{AttributeName=status,KeyType=HASH}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Execution State Table (HTTP polling for task orchestrator)
aws dynamodb create-table \
    --table-name SmartetlProto-ExecutionStateTable \
    --attribute-definitions \
        AttributeName=execution_id,AttributeType=S \
        AttributeName=migration_id,AttributeType=S \
    --key-schema \
        AttributeName=execution_id,KeyType=HASH \
    --global-secondary-indexes \
        'IndexName=migration_id-index,KeySchema=[{AttributeName=migration_id,KeyType=HASH}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Code Execution Table (dedicated table for code execution tracking)
aws dynamodb create-table \
    --table-name SmartetlProto-CodeExecution \
    --attribute-definitions \
        AttributeName=execution_id,AttributeType=S \
        AttributeName=migration_id,AttributeType=S \
        AttributeName=status,AttributeType=S \
        AttributeName=created_at,AttributeType=S \
    --key-schema \
        AttributeName=execution_id,KeyType=HASH \
    --global-secondary-indexes \
        'IndexName=MigrationIndex,KeySchema=[{AttributeName=migration_id,KeyType=HASH},{AttributeName=created_at,KeyType=RANGE}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
        'IndexName=StatusIndex,KeySchema=[{AttributeName=status,KeyType=HASH},{AttributeName=created_at,KeyType=RANGE}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"

# Execution Metadata Table (maps ETL files to source files for reliable execution)
aws dynamodb create-table \
    --table-name SmartetlProto-ExecutionMetadata \
    --attribute-definitions \
        AttributeName=migration_id,AttributeType=S \
        AttributeName=etl_file_name,AttributeType=S \
        AttributeName=source_file_id,AttributeType=S \
        AttributeName=target_table_name,AttributeType=S \
        AttributeName=created_at,AttributeType=S \
    --key-schema \
        AttributeName=migration_id,KeyType=HASH \
        AttributeName=etl_file_name,KeyType=RANGE \
    --global-secondary-indexes \
        'IndexName=SourceFileIndex,KeySchema=[{AttributeName=source_file_id,KeyType=HASH},{AttributeName=created_at,KeyType=RANGE}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
        'IndexName=TargetTableIndex,KeySchema=[{AttributeName=target_table_name,KeyType=HASH},{AttributeName=migration_id,KeyType=RANGE}],Projection={ProjectionType=ALL},ProvisionedThroughput={ReadCapacityUnits=5,WriteCapacityUnits=5}' \
    --billing-mode PAY_PER_REQUEST \
    --endpoint-url http://localhost:4566 || echo "Table may already exist"


echo "🪣 Creating S3 buckets..."

# ETL Bucket (lowercase for S3 compliance)
aws s3 mb s3://smartetlproto-etlbucket \
    --endpoint-url http://localhost:4566 || echo "Bucket may already exist"

# Schemas Bucket (lowercase for S3 compliance)
aws s3 mb s3://smartetlproto-schemasbucket \
    --endpoint-url http://localhost:4566 || echo "Bucket may already exist"

# Set CORS configuration for S3 buckets
echo "🔧 Setting S3 CORS configuration..."
aws s3api put-bucket-cors \
    --bucket smartetlproto-etlbucket \
    --cors-configuration '{
        "CORSRules": [
            {
                "AllowedHeaders": ["*"],
                "AllowedMethods": ["GET", "PUT", "POST", "DELETE"],
                "AllowedOrigins": ["*"],
                "ExposeHeaders": ["ETag"]
            }
        ]
    }' \
    --endpoint-url http://localhost:4566

aws s3api put-bucket-cors \
    --bucket smartetlproto-schemasbucket \
    --cors-configuration '{
        "CORSRules": [
            {
                "AllowedHeaders": ["*"],
                "AllowedMethods": ["GET", "PUT", "POST", "DELETE"],
                "AllowedOrigins": ["*"],
                "ExposeHeaders": ["ETag"]
            }
        ]
    }' \
    --endpoint-url http://localhost:4566

echo "🔐 Creating IAM roles for mock authentication..."

# Create trust policy for authenticated role (simplified for mock auth)
cat > /tmp/trust-policy-authenticated.json << EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Principal": {
        "AWS": "arn:aws:iam::000000000000:root"
      },
      "Action": "sts:AssumeRole"
    }
  ]
}
EOF

# Create authenticated role
AUTHENTICATED_ROLE_RESULT=$(aws iam create-role \
    --role-name etl-authenticated-role-dev \
    --assume-role-policy-document file:///tmp/trust-policy-authenticated.json \
    --endpoint-url http://localhost:4566)

AUTHENTICATED_ROLE_ARN=$(echo $AUTHENTICATED_ROLE_RESULT | jq -r '.Role.Arn')
echo "✅ Authenticated role created: $AUTHENTICATED_ROLE_ARN"

# Create policy for authenticated users (simplified for development)
cat > /tmp/authenticated-policy.json << EOF
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:Scan"
      ],
      "Resource": [
        "arn:aws:dynamodb:us-east-1:000000000000:table/etl-schemas-dev",
        "arn:aws:dynamodb:us-east-1:000000000000:table/migration-jobs",
        "arn:aws:dynamodb:us-east-1:000000000000:table/table-tasks"
      ]
    },
    {
      "Effect": "Allow",
      "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:ListBucket"
      ],
      "Resource": [
        "arn:aws:s3:::etl-schemas-dev-bucket",
        "arn:aws:s3:::etl-schemas-dev-bucket/*",
        "arn:aws:s3:::etl-code-generation-bucket",
        "arn:aws:s3:::etl-code-generation-bucket/*"
      ]
    },
    {
      "Effect": "Allow",
      "Action": [
        "sqs:SendMessage",
        "sqs:ReceiveMessage",
        "sqs:DeleteMessage",
        "sqs:GetQueueUrl",
        "sqs:GetQueueAttributes"
      ],
      "Resource": [
        "arn:aws:sqs:us-east-1:000000000000:schema-summarization-queue",
        "arn:aws:sqs:us-east-1:000000000000:code-generation-queue",
        "arn:aws:sqs:us-east-1:000000000000:code-validation-queue",
        "arn:aws:sqs:us-east-1:000000000000:orchestrator-completion-queue",
        "arn:aws:sqs:us-east-1:000000000000:etl-pipeline-queue"
      ]
    }
  ]
}
EOF

# Attach policy to authenticated role
aws iam put-role-policy \
    --role-name etl-authenticated-role-dev \
    --policy-name etl-authenticated-policy \
    --policy-document file:///tmp/authenticated-policy.json \
    --endpoint-url http://localhost:4566

echo "📝 Configuration complete - using centralized .env file for all environment variables"

echo "🎉 LocalStack initialization complete!"
echo ""
echo "📋 Configuration Summary:"
echo "  DynamoDB Tables:"
echo "    - SmartetlProto-EtlStatusTable (ETL job status)"
echo "    - SmartetlProto-SchemasTable (schema definitions)"
echo "    - SmartetlProto-SourceDataAnalysisProcessing (source data analysis)"
echo "    - SmartetlProto-CodeGeneration (code generation jobs)"
echo "    - SmartetlProto-ExecutionStateTable (HTTP polling execution state)"
echo "    - SmartetlProto-CodeExecution (code execution tracking)"
echo "    - SmartetlProto-ExecutionMetadata (ETL file to source file mappings)"
echo "  S3 Buckets:"
echo "    - smartetlproto-etlbucket (ETL artifacts and generated code)"
echo "    - smartetlproto-schemasbucket (target schema definitions)"
echo "  IAM Role: $AUTHENTICATED_ROLE_ARN"
echo "  Test User: testuser@example.com (via Mock Auth)"
echo "  Test Password: TestPass123!"
echo ""
echo "🌐 Available Services:"
echo "  LocalStack: http://localhost:4566"
echo "  Frontend UI: http://localhost:5173"
echo "  Source Data API: http://localhost:8004"
echo "  Mappings API: http://localhost:8005"
echo "  Code Generation API: http://localhost:8003"
echo "  Code Execution API: http://localhost:8006"
echo "  Schema Definition API: http://localhost:8000"
echo ""
echo "� All configuration is managed through the centralized .env file"
