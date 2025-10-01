import logging
from strands import tool
import boto3
import json
import yaml
from shared.config import config

logger = logging.getLogger(__name__)


def extract_source_table_identifiers(global_code: str, field_mappings: dict) -> set:
    """Extract source table identifiers from global code and field descriptions.
    
    Args:
        global_code: Raw global Python code from mappings.yaml
        field_mappings: Field mappings structure
        
    Returns:
        Set of source table identifiers found in the content
    """
    import re
    
    identifiers = set()
    
    # First, extract identifiers from field descriptions (these are more reliable)
    description_identifiers = set()
    for table_data in field_mappings.values():
        for mapping in table_data.get('mappings', []):
            description = mapping.get('description', '')
            if description:
                # Find {identifier.column} patterns and extract the identifier part
                desc_matches = re.findall(r'\{([a-zA-Z_][a-zA-Z0-9_]*)\.[^}]+\}', description)
                description_identifiers.update(desc_matches)
                
                # Find simple {identifier} patterns that look like table names
                simple_desc_matches = re.findall(r'\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?![.])', description)
                description_identifiers.update(simple_desc_matches)
    
    # Now extract from global code, but only patterns that look like actual table identifiers
    if global_code:
        # Find df_{identifier} patterns - only if identifier looks like a table name
        df_matches = re.findall(r'df_\{([a-zA-Z_][a-zA-Z0-9_]*)\}', global_code)
        identifiers.update(df_matches)
        
        # Only add identifiers from global code if they're also found in descriptions
        # This prevents false positives like {100 + i}
        global_simple_matches = re.findall(r'\{([a-zA-Z_][a-zA-Z0-9_]*)\}(?![.])', global_code)
        for match in global_simple_matches:
            if match in description_identifiers:
                identifiers.add(match)
    
    # Add all description identifiers
    identifiers.update(description_identifiers)
    
    # Filter out any that don't look like table names
    filtered_identifiers = {
        ident for ident in identifiers 
        if re.match(r'^[a-zA-Z_][a-zA-Z0-9_]*$', ident) and not re.search(r'[\+\-\*\/\%\=\<\>\!\&\|\^\(\)\[\]\{\}]', ident)
    }
    
    logger.info(f"✅ Extracted source table identifiers: {filtered_identifiers}")
    return filtered_identifiers


def process_global_code_references(global_code: str, field_mappings: dict) -> str:
    """Process curly brace references in global Python code.
    
    Args:
        global_code: Raw global Python code from mappings.yaml
        field_mappings: Field mappings structure
        
    Returns:
        Processed global code with corrected references
    """
    import re
    
    if not global_code or not global_code.strip():
        return ""
    
    processed_code = global_code
    
    # Extract actual source table identifiers from the mappings content
    source_identifiers = extract_source_table_identifiers(global_code, field_mappings)
    
    # Process each specific source identifier found
    for identifier in source_identifiers:
        escaped_id = re.escape(identifier)
        
        # Replace df_{specific_identifier} with df
        processed_code = re.sub(
            rf'df_\{{{escaped_id}\}}', 
            'df', 
            processed_code
        )
        
        # Replace df_specific_identifier with df (without curly braces)
        processed_code = re.sub(
            rf'df_{escaped_id}(?![a-zA-Z0-9_])', 
            'df', 
            processed_code
        )
        
        # Replace {specific_identifier.column} with df['column']
        processed_code = re.sub(
            rf'\{{{escaped_id}\.([^}}]+)\}}', 
            r"df['\1']", 
            processed_code
        )
        
        # Replace {specific_identifier} ONLY if it appears as a standalone reference
        # Be very conservative - only replace if it's clearly a table reference
        processed_code = re.sub(
            rf'\b\{{{escaped_id}\}}\b(?!\s*[\[\.\+\-\*\/\%\=\<\>\!\&\|\^])', 
            'df', 
            processed_code
        )
    
    logger.info(f"✅ Processed global code references for identifiers: {source_identifiers}")
    return processed_code


@tool
def read_yaml_mappings(s3_mappings_path: str) -> str:
    """Read YAML mappings file directly from S3 and return structured JSON.

    Args:
        s3_mappings_path: S3 path to mappings.yaml file

    Returns:
        JSON string with structured field mappings
    """
    try:
        logger.info(f"📄 Reading YAML mappings from: {s3_mappings_path}")

        # Parse S3 path
        if not s3_mappings_path.startswith("s3://"):
            return f"ERROR: Invalid S3 path format: {s3_mappings_path}"

        bucket, key = s3_mappings_path.replace("s3://", "").split("/", 1)

        # Read file from S3
        s3_client = boto3.client("s3", **config.get_aws_config())
        response = s3_client.get_object(Bucket=bucket, Key=key)
        yaml_content = response["Body"].read().decode("utf-8")

        logger.info(f"✅ YAML content loaded: {len(yaml_content)} characters")

        # Parse YAML
        data = yaml.safe_load(yaml_content)

        # Extract field mappings and global code
        field_mappings = {}
        global_python_code = ""
        
        # Extract global_python_code if present
        if isinstance(data, dict) and "global_python_code" in data:
            global_python_code = data["global_python_code"] or ""
            logger.info(f"✅ Extracted global_python_code: {len(global_python_code)} characters")

        if isinstance(data, dict) and "table_mappings" in data:
            table_mappings_data = data["table_mappings"]

            # Handle both dict and list formats
            if isinstance(table_mappings_data, dict):
                for table_name, table_data in table_mappings_data.items():
                    if isinstance(table_data, dict) and "field_mappings" in table_data:
                        field_mappings[table_name] = {
                            "target_table": table_data.get("target_table", table_name),
                            "mappings": [],
                        }

                        for mapping in table_data["field_mappings"]:
                            source_field = (mapping.get("source_field") or "").strip()
                            target_field = (mapping.get("target_field") or "").strip()
                            operation = mapping.get("operation", "DIRECT_COPY")

                            if operation != "IGNORE" and target_field:
                                field_mappings[table_name]["mappings"].append(
                                    {
                                        "source_field": source_field,
                                        "target_field": target_field,
                                        "operation": operation,
                                        "description": mapping.get("description", ""),
                                        "constant_value": mapping.get(
                                            "constant_value", ""
                                        ),
                                    }
                                )

            elif isinstance(table_mappings_data, list):
                for table_item in table_mappings_data:
                    if isinstance(table_item, dict):
                        table_name = table_item.get("table_name") or table_item.get(
                            "target_table", "unknown"
                        )
                        if "field_mappings" in table_item:
                            field_mappings[table_name] = {
                                "target_table": table_item.get(
                                    "target_table", table_name
                                ),
                                "mappings": [],
                            }

                            for mapping in table_item["field_mappings"]:
                                source_field = (
                                    mapping.get("source_field") or ""
                                ).strip()
                                target_field = (
                                    mapping.get("target_field") or ""
                                ).strip()
                                operation = mapping.get("operation", "DIRECT_COPY")

                                if operation != "IGNORE" and target_field:
                                    field_mappings[table_name]["mappings"].append(
                                        {
                                            "source_field": source_field,
                                            "target_field": target_field,
                                            "operation": operation,
                                            "description": mapping.get(
                                                "description", ""
                                            ),
                                            "constant_value": mapping.get(
                                                "constant_value", ""
                                            ),
                                        }
                                    )

        # Process global_python_code to fix curly brace references
        processed_global_code = ""
        if global_python_code:
            processed_global_code = process_global_code_references(global_python_code, field_mappings)
            logger.info(f"✅ Processed global code references")

        # Build complete result including both field mappings and global code
        complete_result = {
            "field_mappings": field_mappings,
            "global_python_code": processed_global_code
        }
        
        result = json.dumps(complete_result, indent=2)
        logger.info(f"✅ Extracted {len(field_mappings)} table mappings")

        for table_name, table_info in field_mappings.items():
            logger.info(
                f"📋 Table '{table_name}': {len(table_info['mappings'])} field mappings"
            )

        return result

    except Exception as e:
        error_msg = f"Failed to read YAML mappings from {s3_mappings_path}: {str(e)}"
        logger.error(error_msg)
        return f"ERROR: {error_msg}"


@tool
def get_source_file_paths(job_id: str) -> str:
    """Get processed source file paths for the migration job.

    Args:
        job_id: Migration job ID

    Returns:
        JSON string with source file path mappings
    """
    try:
        logger.info(f"� Getting source file paths for job: {job_id}")

        # Access SourceDataAnalysisProcessing table
        dynamodb = boto3.resource("dynamodb", **config.get_aws_config())
        source_data_table = dynamodb.Table(config.source_data_table)

        # Query for source files
        response = source_data_table.scan(
            FilterExpression=boto3.dynamodb.conditions.Attr("migration_id").eq(job_id)
        )

        source_files = response.get("Items", [])
        logger.info(f"📄 Found {len(source_files)} source files")

        # Build file path mappings
        file_paths = {}
        for source_file in source_files:
            file_name = source_file.get("file_name", "")
            processed_path = source_file.get("processed_path", "")

            if file_name and processed_path:
                table_name = file_name.replace(".csv", "").lower()
                file_paths[table_name] = processed_path
                logger.info(f"📋 Mapped {table_name} -> {processed_path}")

        result = json.dumps(file_paths, indent=2)
        logger.info(f"✅ Retrieved {len(file_paths)} file path mappings")
        return result

    except Exception as e:
        error_msg = f"Failed to get source file paths for {job_id}: {str(e)}"
        logger.error(error_msg)
        return f"ERROR: {error_msg}"


@tool
def save_etl_code(code_content: str, file_name: str, job_id: str) -> str:
    """Save generated ETL code to S3.

    Args:
        code_content: Generated Python ETL code
        file_name: Name of the ETL file (e.g., 'Basic_People_etl.py')
        job_id: Migration job ID

    Returns:
        S3 path where code was saved
    """
    try:
        logger.info(f"💾 Saving ETL code: {file_name}")

        s3_client = boto3.client("s3", **config.get_aws_config())
        s3_key = f"{job_id}/generated_code/{file_name}"

        s3_client.put_object(
            Bucket=config.s3_bucket,
            Key=s3_key,
            Body=code_content.encode("utf-8"),
            ContentType="text/x-python",
        )

        s3_path = f"s3://{config.s3_bucket}/{s3_key}"
        logger.info(f"✅ Code saved to: {s3_path}")
        return s3_path

    except Exception as e:
        error_msg = f"Failed to save ETL code {file_name}: {str(e)}"
        logger.error(error_msg)
        return f"ERROR: {error_msg}"


@tool
def save_requirements_file(job_id: str) -> str:
    """Save requirements.txt file to S3.

    Args:
        job_id: Migration job ID

    Returns:
        S3 path where requirements.txt was saved
    """
    try:
        requirements_content = """pandas>=2.1.0
boto3>=1.34.0
pyyaml>=6.0
"""

        s3_client = boto3.client("s3", **config.get_aws_config())
        s3_key = f"{job_id}/generated_code/requirements.txt"

        s3_client.put_object(
            Bucket=config.s3_bucket,
            Key=s3_key,
            Body=requirements_content.encode("utf-8"),
            ContentType="text/plain",
        )

        s3_path = f"s3://{config.s3_bucket}/{s3_key}"
        logger.info(f"✅ Requirements saved to: {s3_path}")
        return s3_path

    except Exception as e:
        error_msg = f"Failed to save requirements.txt: {str(e)}"
        logger.error(error_msg)
        return f"ERROR: {error_msg}"


@tool
def save_table_mapping_record(
    job_id: str, etl_file_name: str, target_table_name: str, source_table_name: str
) -> str:
    """Save table mapping record to database.

    Args:
        job_id: Migration job ID
        etl_file_name: Name of ETL file
        target_table_name: Target table name
        source_table_name: Source table name

    Returns:
        Success message
    """
    try:
        import asyncio
        from api.database import get_database

        database = get_database()
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)

        loop.run_until_complete(
            database.add_table_mapping(
                job_id=job_id,
                etl_file_name=etl_file_name,
                target_table_name=target_table_name,
                source_table_name=source_table_name,
            )
        )

        loop.close()

        logger.info(
            f"📋 Saved table mapping: {etl_file_name} -> {source_table_name} -> {target_table_name}"
        )
        return f"Saved mapping: {etl_file_name} maps {source_table_name} to {target_table_name}"

    except Exception as e:
        error_msg = f"Failed to save table mapping: {str(e)}"
        logger.error(error_msg)
        return f"ERROR: {error_msg}"
