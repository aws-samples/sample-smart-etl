import os
from typing import Dict, Any

class Config:

    def __init__(self):
        # AWS Configuration
        self.aws_region = os.getenv('AWS_DEFAULT_REGION', 'us-east-1')
        self.aws_access_key_id = os.getenv('AWS_ACCESS_KEY_ID')
        self.aws_secret_access_key = os.getenv('AWS_SECRET_ACCESS_KEY')
        self.aws_session_token = os.getenv('AWS_SESSION_TOKEN')
        
        # LocalStack Configuration (needed for local development)
        self.localstack_endpoint = os.getenv('AWS_ENDPOINT_URL', 'http://localstack:4566')
        # In production (Lambda), USE_LOCALSTACK should be false by default
        # Only use LocalStack in development when explicitly set to true
        self.use_localstack = os.getenv('USE_LOCALSTACK', 'false').lower() == 'true'
        
        # S3 Configuration - only what's actually used by load-process
        self.etl_bucket = os.getenv('ETL_BUCKET_NAME', 'smartetlproto-etlbucket')
        
        # Database Configuration (from CDK environment variables)
        self.database_secret_arn = os.getenv('DATABASE_SECRET_ARN')
        self.database_name = os.getenv('DATABASE_NAME', 'SmartetlProtoDatabase')
        self.database_connection_name = os.getenv('DATABASE_CONNECTION_NAME', 'mariadb-connection')
        self.glue_job_name = os.getenv('GLUE_JOB_NAME', 's3-csv-processor-job')


# Global instance
config = Config()
