import os
import boto3
from typing import Dict, Any


class Config:
    """Centralized configuration for the ETL mappings service."""
    
    def __init__(self):
        # AWS Configuration
        self.aws_region = os.getenv('REGION', os.getenv('AWS_DEFAULT_REGION', 'us-east-1'))
        self.aws_access_key_id = os.getenv('AWS_ACCESS_KEY_ID')
        self.aws_secret_access_key = os.getenv('AWS_SECRET_ACCESS_KEY')
        self.aws_session_token = os.getenv('AWS_SESSION_TOKEN')
        
        # LocalStack Configuration
        self.localstack_endpoint = os.getenv('AWS_ENDPOINT_URL', 'http://localstack:4566')
        self.use_localstack = os.getenv('USE_LOCALSTACK', 'false').lower() == 'true'
        
        # S3 Configuration
        self.etl_bucket = os.getenv('ETL_BUCKET_NAME', 'smartetlproto-etlbucket')
        self.schema_bucket = os.getenv('SCHEMA_BUCKET', 'smartetlproto-schemasbucket')
        
        # DynamoDB Configuration
        self.migration_table = os.getenv('MIGRATION_TABLE', 'migrations')
        self.schema_table = os.getenv('SCHEMA_TABLE', 'schemas')
        self.mapping_jobs_table = os.getenv('MAPPING_JOBS_TABLE', 'mapping_jobs')
        
        # Bedrock/Strands Configuration (uses standard AWS region and credentials)
        self.bedrock_model_id = os.getenv('BEDROCK_MODEL_ID', 'us.anthropic.claude-3-7-sonnet-20250219-v1:0')
        self.bedrock_region = os.getenv('BEDROCK_REGION', self.aws_region)
        self.bedrock_max_tokens = int(os.getenv('BEDROCK_MAX_TOKENS', '4000'))
        
        # GenAI Configuration
        self.enable_genai = os.getenv('ENABLE_GENAI', 'true').lower() == 'true'
    
    def get_real_aws_config(self) -> Dict[str, Any]:
        """Get real AWS client configuration (production)."""
        aws_config = {
            'region_name': self.aws_region
        }
        
        # Add credentials if available
        if self.aws_access_key_id:
            aws_config['aws_access_key_id'] = self.aws_access_key_id
        if self.aws_secret_access_key:
            aws_config['aws_secret_access_key'] = self.aws_secret_access_key
        if self.aws_session_token:
            aws_config['aws_session_token'] = self.aws_session_token
        
        # No endpoint_url - uses real AWS
        return aws_config
    
    def get_localstack_config(self) -> Dict[str, Any]:
        """Get LocalStack client configuration (development)."""
        localstack_config = {
            'region_name': self.aws_region,
            'endpoint_url': self.localstack_endpoint
        }
        
        # Add credentials if available
        if self.aws_access_key_id:
            localstack_config['aws_access_key_id'] = self.aws_access_key_id
        if self.aws_secret_access_key:
            localstack_config['aws_secret_access_key'] = self.aws_secret_access_key
        if self.aws_session_token:
            localstack_config['aws_session_token'] = self.aws_session_token
        
        return localstack_config
    
    def get_bedrock_config(self) -> Dict[str, Any]:
        """Get AWS client configuration for Bedrock (always uses real AWS)."""
        bedrock_config = {
            'region_name': self.bedrock_region
        }
        
        # Use standard AWS credentials for Bedrock (same as other real AWS services)
        if self.aws_access_key_id:
            bedrock_config['aws_access_key_id'] = self.aws_access_key_id
        if self.aws_secret_access_key:
            bedrock_config['aws_secret_access_key'] = self.aws_secret_access_key
        if self.aws_session_token:
            bedrock_config['aws_session_token'] = self.aws_session_token
        
        # No endpoint_url - always use real AWS for Bedrock
        return bedrock_config


class AWSClientFactory:
    """Factory for creating AWS clients with production-first approach."""
    
    def __init__(self, config: Config):
        self.config = config
    
    def create_bedrock_client(self):
        """Create Bedrock client - ALWAYS uses real AWS (production mindset)."""
        # Temporarily remove AWS_ENDPOINT_URL to ensure Bedrock bypasses LocalStack
        original_endpoint = os.environ.get('AWS_ENDPOINT_URL')
        if 'AWS_ENDPOINT_URL' in os.environ:
            del os.environ['AWS_ENDPOINT_URL']
        
        try:
            client = boto3.client('bedrock-runtime', **self.config.get_bedrock_config())
        finally:
            # Restore the original endpoint URL for other services
            if original_endpoint:
                os.environ['AWS_ENDPOINT_URL'] = original_endpoint
        
        return client
    
    def create_s3_client(self):
        """Create S3 client - uses LocalStack only in development."""
        if self.config.use_localstack:
            return boto3.client('s3', **self.config.get_localstack_config())
        return boto3.client('s3', **self.config.get_real_aws_config())
    
    def create_dynamodb_resource(self):
        """Create DynamoDB resource - uses LocalStack only in development."""
        if self.config.use_localstack:
            return boto3.resource('dynamodb', **self.config.get_localstack_config())
        return boto3.resource('dynamodb', **self.config.get_real_aws_config())


# Global instances
config = Config()
aws_client_factory = AWSClientFactory(config)
