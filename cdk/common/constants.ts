export const CDK_CONSTRUCT_NAME_PREFIX = "SmartetlProto-";

/* ---------------------------------------------------------------------------------------------------------------
BEDRROCK_MODEL_ID: Identifier for the Bedrock model to be used. Ensure your AWS account has access to this model.
BEDROCK_MAX_TOKENS: Maximum number of tokens for the model to generate in a single response.
BEDROCK_CLIENT_REGION: AWS region where the Bedrock service is accessed.
USE_LOCALSTACK: Flag to indicate if LocalStack should be used for local testing (set to "true" or "false").
ENABLE_GENAI: Flag to enable or disable generative AI features in the application (set to "true" or "false").
-----------------------------------------------------------------------------------------------------------------*/

export const BEDROCK_MODEL_ID = "us.anthropic.claude-3-7-sonnet-20250219-v1:0";
export const BEDROCK_MAX_TOKENS = "50000";
export const BEDROCK_CLIENT_REGION = "us-east-1";
export const USE_LOCALSTACK = "false";
export const ENABLE_GENAI = "true";
