#!/bin/bash

set -e  # Exit on any error

echo "Starting frontend build and deployment process..."

# Step 1: Build CDK
echo "Building CDK..."
cd cdk
npm run build
cd ..

# Step 2: Deploy infrastructure stacks (excluding frontend build stack)
echo "Deploying infrastructure stacks..."
cd cdk
npx cdk deploy ANZPrototypeSmartetlFrontendWafStack ANZPrototypeSmartetlAuthStack ANZPrototypeSmartetlBaseStack ANZPrototypeSmartetlSchemaDefinitionStack ANZPrototypeSmartetlSourceDataStack ANZPrototypeSmartetlFrontendStack --require-approval never
cd ..

# Step 3: Get outputs from deployed stacks
echo "Retrieving stack outputs..."
cd cdk

# Get API endpoint
API_ENDPOINT=$(npx cdk output --stack ANZPrototypeSmartetlBaseStack ApiUrl 2>/dev/null || echo "")
if [ -z "$API_ENDPOINT" ]; then
    echo "Warning: Could not retrieve API endpoint"
    API_ENDPOINT="https://api.example.com"  # fallback
fi

# Get auth values
USER_POOL_ID=$(npx cdk output --stack ANZPrototypeSmartetlAuthStack UserPoolId 2>/dev/null || echo "")
USER_POOL_CLIENT_ID=$(npx cdk output --stack ANZPrototypeSmartetlAuthStack UserPoolClientId 2>/dev/null || echo "")
IDENTITY_POOL_ID=$(npx cdk output --stack ANZPrototypeSmartetlAuthStack IdentityPoolId 2>/dev/null || echo "")

cd ..

# Step 4: Build frontend with environment variables
echo "Building frontend with environment variables..."
cd website

# Set environment variables for the build
export VITE_APP_API_ENDPOINT="$API_ENDPOINT"
export VITE_APP_USER_POOL_ID="$USER_POOL_ID"
export VITE_APP_USER_POOL_CLIENT_ID="$USER_POOL_CLIENT_ID"
export VITE_APP_IDENTITY_POOL_ID="$IDENTITY_POOL_ID"
export VITE_APP_REGION="ap-southeast-2"
export VITE_APP_BYPASS_AUTH="false"

echo "Building with:"
echo "  API_ENDPOINT: $VITE_APP_API_ENDPOINT"
echo "  USER_POOL_ID: $VITE_APP_USER_POOL_ID"
echo "  REGION: $VITE_APP_REGION"

# Install dependencies and build
npm ci
npm run build

cd ..

# Step 5: Deploy frontend build stack
echo "Deploying frontend build stack..."
cd cdk
npx cdk deploy ANZPrototypeSmartetlFrontendBuildStack --require-approval never
cd ..

echo "Frontend build and deployment completed successfully!"

# Get and display the CloudFront URL
cd cdk
CLOUDFRONT_URL=$(npx cdk output --stack ANZPrototypeSmartetlFrontendStack CloudFrontUrl 2>/dev/null || echo "")
if [ -n "$CLOUDFRONT_URL" ]; then
    echo ""
    echo "Your application is available at: $CLOUDFRONT_URL"
fi
cd ..
