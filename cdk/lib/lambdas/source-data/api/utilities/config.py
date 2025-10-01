'''********************************************************************************************************************
 *  Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.                                                *
 *                                                                                                                    *
 *  Licensed under the Amazon Software License (the "License"). You may not use this file except in compliance        *
 *  with the License. A copy of the License is located at                                                             *
 *                                                                                                                    *
 *     https://aws.amazon.com/asl/                                                                                    *
 *                                                                                                                    *
 *  or in the "license" file accompanying this file. This file is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES *
 *  OR CONDITIONS OF ANY KIND, express or implied. See the License for the specific language governing permissions    *
 *  and limitations under the License.                                                                                *
 *******************************************************************************************************************'''

import os
import boto3
from typing import Dict, Any


class Config:
    """Centralized configuration for the source data service."""
    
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
        
        # DynamoDB Configuration
        self.source_table = os.getenv('SOURCE_TABLE_NAME', 'source_data')
        self.ai_analysis_jobs_table = os.getenv('AI_ANALYSIS_JOBS_TABLE', 'ai_analysis_jobs')
        
        # Bedrock Configuration
        self.bedrock_model_id = os.getenv('BEDROCK_MODEL_ID', 'us.anthropic.claude-3-7-sonnet-20250219-v1:0')
        self.bedrock_region = os.getenv('BEDROCK_REGION', self.aws_region)
        self.bedrock_max_tokens = int(os.getenv('BEDROCK_MAX_TOKENS', '4000'))
        
        # GenAI Configuration
        self.enable_genai = os.getenv('ENABLE_GENAI', 'true').lower() == 'true'
        
        print(f"⚙️ [CONFIG] GenAI enabled: {self.enable_genai}")
        print(f"🌍 [CONFIG] Bedrock region: {self.bedrock_region}")
        print(f"🤖 [CONFIG] Bedrock model: {self.bedrock_model_id}")
        print(f"🔧 [CONFIG] Use LocalStack: {self.use_localstack}")
    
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
        
        return aws_config
    
    def get_bedrock_config(self) -> Dict[str, Any]:
        """Get AWS client configuration for Bedrock (always uses real AWS)."""
        bedrock_config = {
            'region_name': self.bedrock_region
        }
        
        # Use standard AWS credentials for Bedrock
        if self.aws_access_key_id:
            bedrock_config['aws_access_key_id'] = self.aws_access_key_id
        if self.aws_secret_access_key:
            bedrock_config['aws_secret_access_key'] = self.aws_secret_access_key
        if self.aws_session_token:
            bedrock_config['aws_session_token'] = self.aws_session_token
        
        return bedrock_config


class AWSClientFactory:
    """Factory for creating AWS clients with production-first approach."""
    
    def __init__(self, config: Config):
        self.config = config
    
    def create_bedrock_client(self):
        """Create Bedrock client - ALWAYS uses real AWS."""
        print(f"🔧 [AWS-CLIENT] Creating Bedrock client for region: {self.config.bedrock_region}")
        
        # Temporarily remove AWS_ENDPOINT_URL to ensure Bedrock bypasses LocalStack
        original_endpoint = os.environ.get('AWS_ENDPOINT_URL')
        if 'AWS_ENDPOINT_URL' in os.environ:
            print(f"🔄 [AWS-CLIENT] Temporarily removing AWS_ENDPOINT_URL: {original_endpoint}")
            del os.environ['AWS_ENDPOINT_URL']
        
        try:
            bedrock_config = self.config.get_bedrock_config()
            print(f"📋 [AWS-CLIENT] Bedrock config: {bedrock_config}")
            client = boto3.client('bedrock-runtime', **bedrock_config)
            print(f"✅ [AWS-CLIENT] Bedrock client created successfully")
        finally:
            # Restore the original endpoint URL for other services
            if original_endpoint:
                print(f"🔄 [AWS-CLIENT] Restoring AWS_ENDPOINT_URL: {original_endpoint}")
                os.environ['AWS_ENDPOINT_URL'] = original_endpoint
        
        return client


# Global instances
config = Config()
aws_client_factory = AWSClientFactory(config)
