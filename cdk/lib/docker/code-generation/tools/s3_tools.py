import boto3
import logging
import json
from strands import tool
from shared.config import config

logger = logging.getLogger(__name__)


def get_s3_client():
    """Get S3 client with current configuration (supports LocalStack)."""
    return boto3.client("s3", **config.get_aws_config())


# Note: All @tool functions have been removed from this file as they are not used in the current orchestrator flow.
# The orchestrator uses a simplified 2-step process that only relies on tools from etl_tools.py
