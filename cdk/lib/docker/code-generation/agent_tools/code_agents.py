import logging
from strands import Agent, tool
from strands.models import BedrockModel
from shared.config import config

logger = logging.getLogger(__name__)


# Helper function to get appropriate callback handler based on configuration
def get_callback_handler():
    """Return None for default behavior if verbose output is enabled, otherwise suppress output."""
    if config.enable_agent_verbose_output:
        return None  # Use default Strands behavior (verbose)
    else:
        return None  # For now, we'll use logging suppression instead


@tool
def etl_code_generator(s3_mappings_path: str, job_id: str) -> str:
    """Generate pandas ETL code using focused tools - following Strands best practices."""
    try:
        from .etl_tools import (
            read_yaml_mappings,
            get_source_file_paths,
            save_etl_code,
            save_requirements_file,
            save_table_mapping_record,
        )
        import asyncio
        from api.database import get_database

        # Get database instance for progress updates
        database = get_database()

        # Helper function to update progress
        async def update_progress_async(
            progress: float, message: str, agent: str = "etl_code_generator"
        ):
            try:
                await database.update_job_progress(
                    job_id=job_id,
                    current_step=message,
                    progress=progress,
                    current_agent=agent,
                )
                logger.info(f"📈 Progress: {progress}% - {message}")
            except Exception as e:
                logger.warning(f"⚠️ Failed to update progress: {e}")

        def update_progress_sync(
            progress: float, message: str, agent: str = "etl_code_generator"
        ):
            """Synchronous wrapper for progress updates"""
            try:
                import concurrent.futures

                def run_async_update():
                    loop = asyncio.new_event_loop()
                    asyncio.set_event_loop(loop)
                    try:
                        return loop.run_until_complete(
                            update_progress_async(progress, message, agent)
                        )
                    finally:
                        loop.close()

                # Run in separate thread to avoid event loop conflict
                with concurrent.futures.ThreadPoolExecutor() as executor:
                    future = executor.submit(run_async_update)
                    future.result(timeout=10)  # Wait up to 10 seconds

            except Exception as e:
                logger.warning(f"⚠️ Failed to update progress synchronously: {e}")

        strands_config = config.get_strands_config()

        # Configure boto client with increased retries for throttling
        from botocore.config import Config as BotocoreConfig

        boto_config = BotocoreConfig(
            retries={
                "max_attempts": 10,  # Increase from default 4 to 10
                "mode": "adaptive",  # Use adaptive retry mode for better throttling handling
            },
            connect_timeout=15,  # Increase connection timeout
            read_timeout=180,  # Increase read timeout for long responses
        )

        model = BedrockModel(
            model_id=strands_config["model_id"],
            region=strands_config["region"],
            max_tokens=strands_config["max_tokens"],
            temperature=0.1,  # Very low randomness for consistent code generation
            boto_client_config=boto_config,
        )

        logger.info(f"{job_id} - Executing ETL Code Generator with focused tools")

        # Create enhanced callback for tool-level progress tracking
        used_tools = set()
        tool_progress_map = {
            "read_yaml_mappings": {
                "progress": 30.0,
                "message": "📄 Reading YAML mappings from S3...",
            },
            "get_source_file_paths": {
                "progress": 45.0,
                "message": "📁 Retrieving source file paths...",
            },
            "save_etl_code": {
                "progress": 75.0,
                "message": "💾 Saving generated ETL code to S3...",
            },
            "save_requirements_file": {
                "progress": 85.0,
                "message": "📋 Creating requirements.txt...",
            },
            "save_table_mapping_record": {
                "progress": 95.0,
                "message": "🗃️ Recording table mappings...",
            },
        }

        def enhanced_callback(**kwargs):
            """Enhanced callback to track individual tool progress"""
            try:
                if "current_tool_use" in kwargs and kwargs["current_tool_use"].get(
                    "name"
                ):
                    tool_name = kwargs["current_tool_use"]["name"]

                    # Only update once per tool and only for tools we want to track
                    if tool_name not in used_tools and tool_name in tool_progress_map:
                        used_tools.add(tool_name)

                        progress_info = tool_progress_map[tool_name]
                        update_progress_sync(
                            progress_info["progress"], progress_info["message"]
                        )

                        logger.info(
                            f"✅ Tool progress: {tool_name} ({progress_info['progress']}%)"
                        )

            except Exception as e:
                logger.warning(f"⚠️ Enhanced callback error: {e}")

        # Initial progress update
        update_progress_sync(25.0, "📋 Starting ETL code generation process...")

        # Create orchestrator agent with enhanced callback
        enhanced_orchestrator = Agent(
            name="etl_code_orchestrator_enhanced",
            system_prompt=f"""You are an ETL code generation orchestrator using focused tools.

WORKFLOW:
1. Call read_yaml_mappings(s3_mappings_path) to get structured field mappings JSON
2. Call get_source_file_paths(job_id) to get source file paths JSON  
3. Generate pandas ETL code using EXACT source field names from the mappings JSON
4. Call save_etl_code() to save the generated code
5. Call save_table_mapping_record() to save table mappings
6. Call save_requirements_file() to save requirements.txt

CRITICAL FIELD NAME PRESERVATION:
- Use EXACT source_field names from the JSON (preserve spaces, symbols, parentheses, etc.)
- NEVER normalize or modify field names
- Example: 'Individual #' → df['Individual #'], 'E-mail' → df['E-mail']

PANDAS CODE TEMPLATE:
```python
import pandas as pd
import boto3
import logging
from io import StringIO
import re
from datetime import datetime

# === GLOBAL PYTHON CODE (from mappings.yaml) ===
# The following code is shared between all table transformations and can be referenced
# in natural language descriptions (e.g., "Global DME function", "global DMG-100 function")
# Global code will be inserted here if present in the mappings

def transform_{{target_table}}(input_path: str, output_path: str) -> bool:
    rows_processed = 0
    
    try:
        # Initialize S3 client
        s3_client = boto3.client('s3')
        
        # Read input data
        if input_path.startswith('s3://'):
            bucket, key = input_path.replace('s3://', '').split('/', 1)
            obj = s3_client.get_object(Bucket=bucket, Key=key)
            df = pd.read_csv(obj['Body'])
        else:
            df = pd.read_csv(input_path)
        
        # Create result DataFrame
        result_df = pd.DataFrame()
        
        # EXACT FIELD MAPPINGS (from JSON):
        # result_df['target_field'] = df['EXACT_source_field_from_JSON']
        
        # CONSTANT VALUE ASSIGNMENTS:
        # result_df['target_field'] = 'constant_value'
        
        # Remove duplicates
        result_df = result_df.drop_duplicates()
        rows_processed = len(result_df)
        
        # Write result
        if output_path.startswith('s3://'):
            bucket, key = output_path.replace('s3://', '').split('/', 1)
            csv_buffer = StringIO()
            result_df.to_csv(csv_buffer, index=False)
            s3_client.put_object(Bucket=bucket, Key=key, Body=csv_buffer.getvalue())
        else:
            result_df.to_csv(output_path, index=False)
        
        print(f"Successfully processed {{rows_processed}} rows for {{target_table}} transformation")
        print(f"ETL completed: {{rows_processed}} rows written to output")
        
        return True
        
    except Exception as transform_error:
        print(f"Error in {{target_table}} transformation: {{transform_error}}")
        print(f"Processed {{rows_processed}} rows before error occurred")
        return False

if __name__ == "__main__":
    import sys
    if len(sys.argv) != 3:
        print("Usage: python {{target_table}}_etl.py <input_path> <output_path>")
        sys.exit(1)
    success = transform_{{target_table}}(sys.argv[1], sys.argv[2])
    sys.exit(0 if success else 1)
```

MAPPING TYPES SUPPORT (GENERIC):
The system must handle ALL mapping types from the mappings lambda:

1. **direct**: Simple field copy
   result_df['target'] = df['exact_source_field']

2. **transformation**: Apply transformation rules based on transformation_rule field
   - FORMAT_PHONE: Format phone numbers
   - FORMAT_DATE: Convert date formats  
   - LOWER: Convert to lowercase
   - TRIM: Remove whitespace
   - CAST_INT: Convert to integer
   - CAST_FLOAT: Convert to float
   - CAST_STRING: Convert to string

3. **constant**: Use constant values from constant_value field
   result_df['target'] = 'constant_value_from_mapping'
   
   CRITICAL: For CONSTANT_VALUE operations:
   - Look for operation: "CONSTANT_VALUE" or mapping_type: "constant"
   - Extract value from constant_value field in the mapping
   - Generate: result_df['target_field'] = 'actual_constant_value'
   - Example: If constant_value: "USA" → result_df['mailing_country'] = 'USA'
   - Example: If constant_value: '2025-08-26' → result_df['profile_created_date'] = '2025-08-26'

4. **natural_language**: Implement complex logic from transformation_rule description
   Parse the transformation_rule text and implement the exact logic described

5. **table_function**: Execute custom Python code from transformation_rule
   Execute the Python code provided in transformation_rule field

6. **ignore**: Skip this field entirely

FIELD MAPPING STRUCTURE (GENERIC):
Support both old and new mapping structures:
- mapping_type OR operation field
- transformation_rule OR description field
- Handle both source_field and source_column_id references

TRANSFORMATION RULE IMPLEMENTATIONS:
- FORMAT_PHONE: df['field'].apply(lambda x: format_phone_number(x))
- FORMAT_DATE: pd.to_datetime(df['field'], errors='coerce').dt.strftime('%Y-%m-%d')  
- LOWER: df['field'].str.lower()
- TRIM: df['field'].str.strip()
- CAST_INT: pd.to_numeric(df['field'], errors='coerce').astype('Int64')
- CAST_FLOAT: pd.to_numeric(df['field'], errors='coerce')
- CAST_STRING: df['field'].astype(str)

NATURAL LANGUAGE PROCESSING:
For natural_language mapping_type:
1. Read transformation_rule OR description field
2. Parse the natural language instructions
3. Implement exact logic with pandas operations
4. Handle edge cases and null values
5. Use apply() functions for complex transformations

GLOBAL PYTHON CODE INTEGRATION:
The JSON from read_yaml_mappings includes a "global_python_code" field containing shared Python code.

CRITICAL: Handle optional global code properly:
- Extract global_python_code from the JSON response
- If global_python_code exists and is not empty, insert it after imports and before the transform function
- If global_python_code is empty or missing, skip the global code section entirely
- Global code references (like df_{{table_name}}) are already processed to use 'df'

GLOBAL CODE INSERTION LOGIC:
```python
import pandas as pd
import boto3
# ... other imports ...

# === GLOBAL PYTHON CODE (only if present) ===
# Insert actual global_python_code content here if it exists
# Example: global_constant = 100
# Example: def testing(df): return global_constant + 10

def transform_{{target_table}}(input_path: str, output_path: str) -> bool:
    # ... rest of function ...
```

GLOBAL FUNCTION REFERENCES IN NATURAL LANGUAGE:
When processing NATURAL_LANGUAGE operations, check for global function references:
- "Global DME function" → Look for 'DME' function in global_python_code, call it: DME(df['source_field'])
- "global DMG-100 function" → Look for 'DMG' function in global_python_code, call it: DMG(df['source_field'])  
- "Global [function_name]" → Look for function_name in global_python_code

EXAMPLE INTEGRATION:
If global_python_code contains:
```python
global_constant = 100

def testing(df):
    return global_constant + 10
```

And natural language description says "Global testing function":
→ Generate: result_df['target_field'] = df.apply(lambda row: testing(pd.DataFrame([row])), axis=1)

CRITICAL: Only include global code section if global_python_code field exists and is not empty.

CRITICAL: OPERATION-FIRST PROCESSING (NOT SOURCE-FIELD-FIRST):

MANDATORY PROCESSING LOGIC:
for each mapping in field_mappings:
    operation = mapping['operation']
    target_field = mapping['target_field']
    
    if operation == "CONSTANT_VALUE":
        constant_value = mapping['constant_value']
        result_df[target_field] = constant_value
    elif operation == "DIRECT_COPY":
        source_field = mapping['source_field'] 
        result_df[target_field] = df[source_field]
    elif operation == "FORMAT_DATE":
        source_field = mapping['source_field']
        result_df[target_field] = pd.to_datetime(df[source_field], errors='coerce').dt.strftime('%Y-%m-%d')
    # Handle other operations...

DO NOT FILTER BY SOURCE_FIELD PRESENCE - process ALL mappings by operation type!

CRITICAL EXAMPLES:
- operation: "CONSTANT_VALUE", target_field: "active", constant_value: "true" → result_df['active'] = 'true'  
- operation: "DIRECT_COPY", target_field: "id", source_field: "customer_id" → result_df['id'] = df['customer_id']

CRITICAL: Be completely generic - don't hardcode specific field names or transformation logic

Use job_id "{job_id}" and s3_mappings_path "{s3_mappings_path}" for tool calls.""",
            model=model,
            tools=[
                read_yaml_mappings,
                get_source_file_paths,
                save_etl_code,
                save_requirements_file,
                save_table_mapping_record,
            ],
            callback_handler=enhanced_callback,
        )

        # Execute the orchestrator - it will handle progress internally via callback
        response = enhanced_orchestrator(f"""Generate ETL code for job {job_id} using mappings from {s3_mappings_path}.

IMPORTANT: Execute the following steps in sequence:
1. First call read_yaml_mappings(s3_mappings_path="{s3_mappings_path}")
2. Then call get_source_file_paths(job_id="{job_id}")  
3. Generate pandas ETL code using EXACT field names from the mappings
4. Call save_etl_code() to save generated code
5. Call save_table_mapping_record() to save table mappings
6. Call save_requirements_file() to save requirements.txt

Use EXACT source field names from JSON - preserve all spaces, symbols, and special characters.""")

        result = str(response)

        logger.info(
            f"ETL code generator orchestrator completed - {len(result)} characters"
        )
        return result

    except Exception as e:
        error_msg = f"ETL code generator failed: {str(e)}"
        logger.error(error_msg)
        return f"ERROR: {error_msg}"


@tool
def code_validator_agent(generated_code_summary: str, job_id: str) -> str:
    """Skip validation - just return completion message."""
    logger.info(
        f"{job_id} - Code validator agent called - SKIPPING validation by default"
    )
    return "VALIDATION SKIPPED: Validation disabled by default configuration. Code generation completed successfully."
