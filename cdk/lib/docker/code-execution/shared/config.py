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
from typing import Dict, Any

from shared.environment import EnvironmentConfig


class Config:
    """Configuration class for code execution services."""

    def __init__(self, env_config: EnvironmentConfig = None):
        # Use provided environment config or create new one
        self.env = env_config or EnvironmentConfig()

        # AWS Configuration (delegate to environment config)
        self.aws_access_key_id = self.env.aws_access_key_id
        self.aws_secret_access_key = self.env.aws_secret_access_key
        self.aws_session_token = self.env.aws_session_token
        self.aws_region = self.env.aws_region

        # Infrastructure Resources
        self.s3_bucket = os.getenv("S3_BUCKET", "smartetlproto-etlbucket")
        self.code_gen_bucket = os.getenv(
            "CODE_GEN_BUCKET", "etl-code-generation-bucket"
        )
        self.execution_table = os.getenv(
            "EXECUTION_TABLE", "SmartetlProto-CodeExecution"
        )
        self.code_gen_table = os.getenv("CODE_GEN_TABLE", "SmartetlProto-CodeGeneration")
        self.execution_metadata_table = os.getenv(
            "EXECUTION_METADATA_TABLE", "SmartetlProto-ExecutionMetadata"
        )
        self.source_data_table = os.getenv(
            "SOURCE_DATA_TABLE", "SmartetlProto-SourceDataAnalysisProcessing"
        )

        # Service Configuration
        self.api_port = int(os.getenv("API_PORT", 8007))
        self.executor_port = int(os.getenv("EXECUTOR_PORT", 8011))
        self.ai_assistant_port = int(os.getenv("AI_ASSISTANT_PORT", 8012))

        # Execution Configuration
        self.max_execution_time = int(
            os.getenv("MAX_EXECUTION_TIME", 1800)
        )  # 30 minutes
        self.default_memory_limit_mb = int(os.getenv("DEFAULT_MEMORY_LIMIT_MB", 512))
        self.default_cpu_cores = int(os.getenv("DEFAULT_CPU_CORES", 256))
        self.temp_dir = os.getenv("TEMP_DIR", "/tmp/executions")

        # Model Configuration
        self.strands_model_id = os.getenv(
            "STRANDS_MODEL_ID", "us.anthropic.claude-3-7-sonnet-20250219-v1:0"
        )
        self.strands_region = os.getenv("STRANDS_REGION", self.aws_region)
        self.strands_max_tokens = int(os.getenv("STRANDS_MAX_TOKENS", 4000))

        # Only log config values in non-production environments
        if not self.env.is_production:
            import logging

            logger = logging.getLogger(__name__)
            logger.info(
                f"Configuration loaded for {self.env.environment.value} environment"
            )

    def get_aws_config(self) -> Dict[str, Any]:
        """Get AWS client configuration (delegate to environment config)."""
        return self.env.get_aws_config()

    def get_s3_config(self) -> Dict[str, Any]:
        """Get S3 client configuration."""
        return self.get_aws_config()

    def get_dynamodb_config(self) -> Dict[str, Any]:
        """Get DynamoDB client configuration."""
        return self.get_aws_config()


# Global instances
from shared.environment import env_config

config = Config(env_config)
