import os
from typing import Dict, Any


class Config:
    """Centralized configuration for the ETL code generation service."""

    def __init__(self):
        # AWS Configuration
        self.aws_region = os.getenv(
            "REGION", os.getenv("AWS_DEFAULT_REGION", "us-east-1")
        )
        self.aws_access_key_id = os.getenv("AWS_ACCESS_KEY_ID")
        self.aws_secret_access_key = os.getenv("AWS_SECRET_ACCESS_KEY")
        self.aws_session_token = os.getenv("AWS_SESSION_TOKEN")

        # LocalStack Configuration
        self.localstack_endpoint = os.getenv(
            "AWS_ENDPOINT_URL", "http://localstack:4566"
        )
        self.use_localstack = os.getenv("USE_LOCALSTACK", "false").lower() == "true"

        # S3 Configuration - CRITICAL: Must use environment variable set by CDK
        self.s3_bucket = os.getenv("S3_BUCKET")
        if not self.s3_bucket:
            raise ValueError(
                "CRITICAL: S3_BUCKET environment variable not set! Check CDK configuration."
            )

        # Additional buckets
        self.schema_bucket = os.getenv(
            "SCHEMA_BUCKET", self.s3_bucket
        )  # Default to same bucket if not set
        self.code_gen_bucket = os.getenv(
            "CODE_GEN_BUCKET", self.s3_bucket
        )  # Default to same bucket if not set

        # Strands Configuration (uses standard AWS region and credentials)
        self.strands_model_id = os.getenv(
            "STRANDS_MODEL_ID", "us.anthropic.claude-3-7-sonnet--v1:0"
        )
        self.strands_region = os.getenv("STRANDS_REGION", self.aws_region)
        self.strands_max_tokens = int(os.getenv("STRANDS_MAX_TOKENS", "4000"))

        # Agent Output Configuration
        self.enable_agent_verbose_output = (
            os.getenv("ENABLE_AGENT_VERBOSE_OUTPUT", "false").lower() == "true"
        )

        # Database Configuration (DynamoDB)
        self.dynamodb_table = os.getenv("DYNAMODB_TABLE", "migration-jobs")
        self.dynamodb_migrations_table = os.getenv(
            "DYNAMODB_MIGRATIONS_TABLE", "SmartetlProto-ETLStatus"
        )
        self.execution_metadata_table = os.getenv(
            "EXECUTION_METADATA_TABLE", "SmartetlProto-ExecutionMetadata"
        )
        self.source_data_table = os.getenv(
            "SOURCE_DATA_TABLE", "SmartetlProto-SourceDataAnalysisProcessing"
        )

        # Service URLs (for local development)
        self.api_port = int(os.getenv("API_PORT", "8006"))
        self.orchestrator_port = int(os.getenv("ORCHESTRATOR_PORT", "8000"))

    def get_aws_config(self) -> Dict[str, Any]:
        """Get AWS client configuration."""
        aws_config = {"region_name": self.aws_region}

        # Add credentials if available
        if self.aws_access_key_id:
            aws_config["aws_access_key_id"] = self.aws_access_key_id
        if self.aws_secret_access_key:
            aws_config["aws_secret_access_key"] = self.aws_secret_access_key
        if self.aws_session_token:
            aws_config["aws_session_token"] = self.aws_session_token

        # Use LocalStack endpoint if configured
        if self.use_localstack:
            aws_config["endpoint_url"] = self.localstack_endpoint

        return aws_config

    def get_strands_config(self) -> Dict[str, Any]:
        """Get Strands model configuration."""
        return {
            "model_id": self.strands_model_id,
            "region": self.strands_region,
            "max_tokens": self.strands_max_tokens,
        }


# Global config instance
config = Config()
