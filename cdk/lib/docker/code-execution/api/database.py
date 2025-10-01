import boto3
import logging
from datetime import datetime
from typing import Dict, Any, List, Optional
from decimal import Decimal

from shared.config import config
from shared.models import ExecutionRecord, ExecutionStatus

logger = logging.getLogger(__name__)


class ExecutionDatabase:
    """Database operations for execution tracking."""

    def __init__(self):
        self.dynamodb = boto3.resource("dynamodb", **config.get_dynamodb_config())
        self.table = self.dynamodb.Table(config.execution_table)
        logger.info(
            f"Initialized execution database with table: {config.execution_table}"
        )

    async def create_execution_record(
        self, execution_id: str, request_data: Dict[str, Any]
    ) -> ExecutionRecord:
        """Create a new execution record."""

        logger.info(f"🔄 Database creating execution record for {execution_id}")
        logger.info(f"📄 Request data: {request_data}")

        now = datetime.utcnow().isoformat()

        # Extract resource config or use defaults
        resource_config = request_data.get("resource_config", {})
        logger.info(f"📊 Resource config from request: {resource_config}")

        memory_mb = (
            resource_config.get("memory_mb", config.default_memory_limit_mb)
            if resource_config
            else config.default_memory_limit_mb
        )
        cpu_cores = (
            resource_config.get("cpu_cores", config.default_cpu_cores)
            if resource_config
            else config.default_cpu_cores
        )
        timeout_seconds = (
            resource_config.get("timeout_seconds", config.max_execution_time)
            if resource_config
            else config.max_execution_time
        )

        logger.info(
            f"🛠️  Using resources: memory={memory_mb}MB, cpu={cpu_cores}, timeout={timeout_seconds}s"
        )

        # Get the correct input path from source data table
        migration_id = request_data["migration_id"]
        table_name = request_data["table_name"]
        file_name = request_data["file_name"]

        input_path = await self._get_processed_file_path(
            migration_id, table_name, file_name
        )
        output_path = f"s3://{config.s3_bucket}/{migration_id}/processed/execution-{execution_id}/{table_name}.csv"
        log_path = f"s3://{config.s3_bucket}/{migration_id}/logs/execution-{execution_id}/{table_name}_execution.log"

        # DEBUG: Log the paths being created
        logger.info(f"🔧 DATABASE DEBUG: Creating execution record for {execution_id}")
        logger.info(f"🔧 DATABASE DEBUG: input_path = {input_path}")
        logger.info(f"🔧 DATABASE DEBUG: output_path = {output_path}")
        logger.info(f"🔧 DATABASE DEBUG: log_path = {log_path}")
        logger.info(f"🔧 DATABASE DEBUG: s3_bucket = {config.s3_bucket}")

        record = {
            "execution_id": execution_id,
            "migration_id": migration_id,
            "file_name": request_data["file_name"],
            "table_name": table_name,
            "status": ExecutionStatus.QUEUED.value,
            "created_at": now,
            "updated_at": now,
            # Execution details
            "input_path": input_path,
            "output_path": output_path,
            "log_path": log_path,
            # Progress tracking
            "progress": Decimal("0.0"),
            "current_step": "Queued for execution",
            # Resource configuration
            "memory_mb": memory_mb,
            "cpu_cores": cpu_cores,
            "timeout_seconds": timeout_seconds,
            # Results and metrics
            "rows_processed": 0,
            "input_file_size": 0,
            "output_file_size": 0,
            "execution_time_seconds": 0,
            # Error handling
            "retry_count": 0,
            "max_retries": 3,
            # Priority
            "priority": request_data.get("priority", 1),
        }

        try:
            self.table.put_item(Item=record)
            logger.info(f"Created execution record: {execution_id}")

            return ExecutionRecord(**record)

        except Exception as e:
            logger.error(f"Failed to create execution record: {str(e)}")
            raise

    async def get_execution_record(self, execution_id: str) -> Optional[Dict[str, Any]]:
        """Get execution record by ID."""

        try:
            response = self.table.get_item(Key={"execution_id": execution_id})

            if "Item" in response:
                # Convert Decimal objects to float for JSON serialization
                return self._convert_decimals(response["Item"])

            return None

        except Exception as e:
            logger.error(f"Failed to get execution record {execution_id}: {str(e)}")
            raise

    async def update_execution_status(
        self,
        execution_id: str,
        status: ExecutionStatus,
        progress: float = None,
        current_step: str = None,
        metrics: Dict[str, Any] = None,
    ):
        """Update execution status and progress."""

        update_expression = "SET #status = :status, updated_at = :updated_at"
        expression_values = {
            ":status": status.value,
            ":updated_at": datetime.utcnow().isoformat(),
        }
        expression_names = {"#status": "status"}

        if progress is not None:
            update_expression += ", progress = :progress"
            expression_values[":progress"] = Decimal(str(progress))

        if current_step:
            update_expression += ", current_step = :current_step"
            expression_values[":current_step"] = current_step

        # CRITICAL FIX: Only set started_at if status is RUNNING and we don't already have completed_at
        if status == ExecutionStatus.RUNNING:
            # Check if execution is already completed - prevent race condition overwrites
            try:
                current_record = self.table.get_item(Key={"execution_id": execution_id})
                if "Item" in current_record and current_record["Item"].get(
                    "completed_at"
                ):
                    logger.warning(
                        f"⚠️ RACE CONDITION PREVENTED: Execution {execution_id} already completed, ignoring RUNNING status update"
                    )
                    return  # Don't overwrite completed execution with running status
                elif "started_at" not in update_expression:
                    update_expression += ", started_at = :started_at"
                    expression_values[":started_at"] = datetime.utcnow().isoformat()
            except Exception as e:
                logger.warning(
                    f"⚠️ Could not check current record for race condition: {e}"
                )
                # Proceed with update anyway
                if "started_at" not in update_expression:
                    update_expression += ", started_at = :started_at"
                    expression_values[":started_at"] = datetime.utcnow().isoformat()

        if status in [ExecutionStatus.COMPLETED, ExecutionStatus.FAILED]:
            update_expression += ", completed_at = :completed_at"
            expression_values[":completed_at"] = datetime.utcnow().isoformat()

        if metrics:
            for key, value in metrics.items():
                update_expression += f", {key} = :{key}"
                expression_values[f":{key}"] = value

        try:
            self.table.update_item(
                Key={"execution_id": execution_id},
                UpdateExpression=update_expression,
                ExpressionAttributeValues=expression_values,
                ExpressionAttributeNames=expression_names if expression_names else None,
            )

            logger.info(f"Updated execution {execution_id} status to {status.value}")

        except Exception as e:
            logger.error(f"Failed to update execution status: {str(e)}")
            raise

    async def mark_execution_failed(
        self,
        execution_id: str,
        error_message: str,
        error_details: Dict[str, Any] = None,
    ):
        """Mark execution as failed with error details."""

        update_expression = """
        SET #status = :status, 
            updated_at = :updated_at,
            completed_at = :completed_at,
            error_message = :error_message,
            current_step = :current_step,
            progress = :progress
        """

        expression_values = {
            ":status": ExecutionStatus.FAILED.value,
            ":updated_at": datetime.utcnow().isoformat(),
            ":completed_at": datetime.utcnow().isoformat(),
            ":error_message": error_message,
            ":current_step": f"Failed: {error_message}",
            ":progress": Decimal("0.0"),
        }

        expression_names = {"#status": "status"}

        if error_details:
            update_expression += ", error_details = :error_details"
            expression_values[":error_details"] = error_details

        try:
            self.table.update_item(
                Key={"execution_id": execution_id},
                UpdateExpression=update_expression,
                ExpressionAttributeValues=expression_values,
                ExpressionAttributeNames=expression_names,
            )

            logger.info(f"Marked execution {execution_id} as failed: {error_message}")

        except Exception as e:
            logger.error(f"Failed to mark execution as failed: {str(e)}")
            raise

    async def get_migration_executions(self, migration_id: str) -> List[Dict[str, Any]]:
        """Get all executions for a migration."""

        try:
            logger.info(
                f"🔍 DATABASE DEBUG: Querying DynamoDB for migration_id = {migration_id}"
            )

            response = self.table.scan(
                FilterExpression="migration_id = :migration_id",
                ExpressionAttributeValues={":migration_id": migration_id},
                ConsistentRead=True,  # Force consistent read to avoid eventual consistency issues
            )

            logger.info(
                f"🔍 DATABASE DEBUG: DynamoDB returned {len(response.get('Items', []))} items"
            )

            executions = []
            for i, item in enumerate(response["Items"]):
                converted_item = self._convert_decimals(item)
                execution_id = converted_item.get("execution_id", "unknown")
                table_name = converted_item.get("table_name", "unknown")
                status = converted_item.get("status", "unknown")
                updated_at = converted_item.get("updated_at", "unknown")
                progress = converted_item.get("progress", 0)

                logger.info(
                    f"🔍 DATABASE DEBUG: Item {i + 1}: {table_name} | {execution_id[:8]}... | Status: {status} | Updated: {updated_at} | Progress: {progress}%"
                )

                executions.append(converted_item)

            # Handle pagination if needed
            while "LastEvaluatedKey" in response:
                logger.info(f"🔍 DATABASE DEBUG: Paginating DynamoDB results...")
                response = self.table.scan(
                    FilterExpression="migration_id = :migration_id",
                    ExpressionAttributeValues={":migration_id": migration_id},
                    ExclusiveStartKey=response["LastEvaluatedKey"],
                    ConsistentRead=True,
                )

                for item in response["Items"]:
                    converted_item = self._convert_decimals(item)
                    executions.append(converted_item)

            logger.info(
                f"🔍 DATABASE DEBUG: Total executions retrieved: {len(executions)}"
            )
            return executions

        except Exception as e:
            logger.error(f"Failed to get migration executions: {str(e)}")
            raise

    async def get_execution_status(
        self, migration_id: str, table_name: str
    ) -> Optional[str]:
        """Get execution status for a specific migration and table."""

        try:
            response = self.table.scan(
                FilterExpression="migration_id = :migration_id AND table_name = :table_name",
                ExpressionAttributeValues={
                    ":migration_id": migration_id,
                    ":table_name": table_name,
                },
            )

            if response["Items"]:
                # Return the most recent execution status
                latest_execution = max(response["Items"], key=lambda x: x["created_at"])
                return latest_execution["status"]

            return None

        except Exception as e:
            logger.error(f"Failed to get execution status: {str(e)}")
            return None

    async def list_executions(
        self, status_filter: str = None, limit: int = 50
    ) -> List[Dict[str, Any]]:
        """List executions with optional status filter."""

        try:
            if status_filter:
                response = self.table.scan(
                    FilterExpression="#status = :status",
                    ExpressionAttributeNames={"#status": "status"},
                    ExpressionAttributeValues={":status": status_filter},
                    Limit=limit,
                )
            else:
                response = self.table.scan(Limit=limit)

            executions = []
            for item in response["Items"]:
                executions.append(self._convert_decimals(item))

            # Sort by created_at descending (most recent first)
            executions.sort(key=lambda x: x["created_at"], reverse=True)

            return executions

        except Exception as e:
            logger.error(f"Failed to list executions: {str(e)}")
            raise

    async def _get_processed_file_path(
        self, migration_id: str, table_name: str, file_name: str
    ) -> str:
        """Get the processed file path using ExecutionMetadata table first, then fallback to legacy methods."""

        try:
            logger.info(
                f"🔍 Looking up processed file path for migration {migration_id}, table {table_name}, file {file_name}"
            )

            # Step 1: Try ExecutionMetadata table first (NEW - Direct mapping)
            processed_path = await self._get_processed_file_from_metadata(
                migration_id, file_name
            )

            if processed_path:
                logger.info(
                    f"✅ Found processed file using ExecutionMetadata: {processed_path}"
                )
                return processed_path

            # Step 2: Try to get table mapping from code generation service (EXISTING)
            source_table_name = await self._get_source_table_from_mappings(
                migration_id, table_name, file_name
            )

            if source_table_name:
                logger.info(
                    f"📋 Found table mapping: {table_name} -> {source_table_name}"
                )

                # Step 3: Use the source table name to find the processed file
                processed_path = await self._lookup_processed_file_by_source_table(
                    migration_id, source_table_name
                )

                if processed_path:
                    logger.info(
                        f"✅ Found processed file using mappings: {processed_path}"
                    )
                    return processed_path

            # Step 4: Fallback to legacy file name matching
            logger.info(f"⚠️  No table mapping found, trying legacy file name matching")
            processed_path = await self._lookup_processed_file_legacy(
                migration_id, table_name, file_name
            )

            if processed_path:
                logger.info(
                    f"✅ Found processed file using legacy matching: {processed_path}"
                )
                return processed_path

            # Step 5: Final fallback
            fallback_path = (
                f"s3://{config.s3_bucket}/{migration_id}/source/{table_name}.csv"
            )
            logger.warning(
                f"⚠️  No processed path found, using fallback: {fallback_path}"
            )
            return fallback_path

        except Exception as e:
            logger.error(f"❌ Error getting processed file path: {str(e)}")
            # Return fallback path on error
            fallback_path = (
                f"s3://{config.s3_bucket}/{migration_id}/source/{table_name}.csv"
            )
            logger.warning(f"⚠️  Using fallback path due to error: {fallback_path}")
            return fallback_path

    async def _get_processed_file_from_metadata(
        self, migration_id: str, etl_file_name: str
    ) -> str:
        """Get processed file path directly from ExecutionMetadata table (NEW METHOD)."""

        try:
            # Access the ExecutionMetadata table
            execution_metadata_table = self.dynamodb.Table(
                config.execution_metadata_table
            )

            logger.info(
                f"🔍 Querying ExecutionMetadata table for migration {migration_id}, ETL file {etl_file_name}"
            )

            # Query the ExecutionMetadata table directly
            response = execution_metadata_table.get_item(
                Key={"migration_id": migration_id, "etl_file_name": etl_file_name}
            )

            if "Item" in response:
                metadata = response["Item"]
                source_processed_path = metadata.get("source_processed_path", "")

                if source_processed_path:
                    processed_path = f"s3://{config.s3_bucket}/{source_processed_path}"
                    logger.info(
                        f"✅ ExecutionMetadata direct hit: {etl_file_name} -> {processed_path}"
                    )
                    return processed_path
                else:
                    logger.warning(
                        f"⚠️  ExecutionMetadata record found but no source_processed_path: {metadata}"
                    )
            else:
                logger.info(
                    f"📋 No ExecutionMetadata record found for {migration_id}/{etl_file_name}"
                )

            return None

        except Exception as e:
            logger.error(f"❌ Error querying ExecutionMetadata table: {str(e)}")
            import traceback

            logger.error(f"❌ Stack trace: {traceback.format_exc()}")
            return None

    async def _get_source_table_from_mappings(
        self, migration_id: str, target_table_name: str, etl_file_name: str
    ) -> str:
        """Get source table name from code generation table mappings."""

        try:
            # Access the code generation table using environment variable
            code_gen_table_name = config.code_gen_table
            code_gen_table = self.dynamodb.Table(code_gen_table_name)

            logger.info(
                f"🔍 Looking up table mappings for migration {migration_id}, target: {target_table_name}, ETL file: {etl_file_name}"
            )

            # Get the code generation job record (migration_id = job_id)
            response = code_gen_table.get_item(Key={"job_id": migration_id})

            if "Item" not in response:
                logger.warning(
                    f"⚠️  No code generation record found for migration {migration_id}"
                )
                return None

            job_record = response["Item"]
            table_mappings = job_record.get("table_mappings", [])

            logger.info(
                f"📋 Found {len(table_mappings)} table mappings for migration {migration_id}"
            )

            # Log all available mappings for debugging
            for i, mapping in enumerate(table_mappings):
                mapping_target = mapping.get("target_table_name", "")
                mapping_etl_file = mapping.get("etl_file_name", "")
                mapping_source = mapping.get("source_table_name", "")
                logger.info(
                    f"📋 Mapping {i + 1}: ETL='{mapping_etl_file}' | Source='{mapping_source}' | Target='{mapping_target}'"
                )

            # Look for matching mapping by target table name or ETL file name
            for mapping in table_mappings:
                mapping_target = mapping.get("target_table_name", "")
                mapping_etl_file = mapping.get("etl_file_name", "")
                mapping_source = mapping.get("source_table_name", "")

                logger.info(f"📋 Testing mapping match:")
                logger.info(
                    f"    ETL file: '{etl_file_name}' vs '{mapping_etl_file}' -> {etl_file_name == mapping_etl_file}"
                )
                logger.info(
                    f"    Target table: '{target_table_name}' vs '{mapping_target}' -> {target_table_name == mapping_target}"
                )
                logger.info(
                    f"    ETL without .py: '{etl_file_name.replace('_etl.py', '')}' vs '{mapping_target}' -> {etl_file_name.replace('_etl.py', '') == mapping_target}"
                )

                # Match by target table name or ETL file name
                if (
                    mapping_target == target_table_name
                    or mapping_etl_file == etl_file_name
                    or target_table_name in mapping_target
                    or etl_file_name.replace("_etl.py", "") == mapping_target
                ):
                    logger.info(
                        f"✅ Found table mapping match: {target_table_name} -> {mapping_source}"
                    )
                    return mapping_source
                else:
                    logger.info(f"❌ No match for this mapping")

            logger.warning(
                f"⚠️  No table mapping found for target='{target_table_name}', ETL='{etl_file_name}' in {len(table_mappings)} mappings"
            )
            return None

        except Exception as e:
            logger.error(f"❌ Error getting source table from mappings: {str(e)}")
            import traceback

            logger.error(f"❌ Stack trace: {traceback.format_exc()}")
            return None

    async def _lookup_processed_file_by_source_table(
        self, migration_id: str, source_table_name: str
    ) -> str:
        """Look up processed file by source table name in source data table."""

        try:
            # Access the source data table
            source_table = self.dynamodb.Table(config.source_data_table)

            logger.info(
                f"🔍 Looking up processed file for source table: {source_table_name}"
            )

            # Filter records by migration_id
            response = source_table.scan(
                FilterExpression="migration_id = :migration_id",
                ExpressionAttributeValues={":migration_id": migration_id},
            )

            files = response.get("Items", [])
            logger.info(
                f"📄 Found {len(files)} source files for migration {migration_id}"
            )

            # Log all available files for debugging
            for i, file_item in enumerate(files):
                file_name = file_item.get("file_name", "")
                processed_path = file_item.get("processed_path", "No processed_path")
                logger.info(f"📋 File {i + 1}: {file_name} -> {processed_path}")

            # Enhanced matching logic with multiple strategies
            for file_item in files:
                file_name_from_db = file_item.get("file_name", "")
                processed_path = file_item.get("processed_path", "")

                # Skip if no processed path
                if not processed_path:
                    logger.info(f"📋 Skipping {file_name_from_db} - no processed_path")
                    continue

                logger.info(
                    f"📋 Testing match: '{file_name_from_db}' vs source table '{source_table_name}'"
                )

                # Strategy 1: Exact match (case insensitive)
                if (
                    file_name_from_db.lower().replace(".csv", "")
                    == source_table_name.lower()
                ):
                    logger.info(f"✅ Strategy 1 - Exact match: {file_name_from_db}")
                    processed_s3_path = f"s3://{config.s3_bucket}/{processed_path}"
                    logger.info(f"✅ Found processed file: {processed_s3_path}")
                    return processed_s3_path

                # Strategy 2: Source table name contains file name (without extensions)
                clean_file_name = file_name_from_db.replace(".csv", "").lower()
                clean_source_table = source_table_name.lower()

                if (
                    clean_source_table in clean_file_name
                    or clean_file_name in clean_source_table
                ):
                    logger.info(f"✅ Strategy 2 - Substring match: {file_name_from_db}")
                    processed_s3_path = f"s3://{config.s3_bucket}/{processed_path}"
                    logger.info(f"✅ Found processed file: {processed_s3_path}")
                    return processed_s3_path

                # Strategy 3: Remove common prefixes and compare
                clean_file_normalized = (
                    clean_file_name.replace("source_", "")
                    .replace("target_", "")
                    .replace("raw_", "")
                )
                clean_source_normalized = (
                    clean_source_table.replace("source_", "")
                    .replace("target_", "")
                    .replace("raw_", "")
                )

                if clean_file_normalized == clean_source_normalized:
                    logger.info(
                        f"✅ Strategy 3 - Normalized match: {file_name_from_db} -> {clean_file_normalized}"
                    )
                    processed_s3_path = f"s3://{config.s3_bucket}/{processed_path}"
                    logger.info(f"✅ Found processed file: {processed_s3_path}")
                    return processed_s3_path

                # Strategy 4: Check if source table name appears anywhere in the processed_path
                if source_table_name.lower() in processed_path.lower():
                    logger.info(
                        f"✅ Strategy 4 - Found in processed_path: {processed_path}"
                    )
                    processed_s3_path = f"s3://{config.s3_bucket}/{processed_path}"
                    logger.info(f"✅ Found processed file: {processed_s3_path}")
                    return processed_s3_path

                logger.info(f"❌ No match found for: {file_name_from_db}")

            logger.warning(
                f"⚠️  No processed file found for source table '{source_table_name}' after trying all strategies"
            )
            logger.warning(
                f"Available files: {[f.get('file_name', '') for f in files]}"
            )
            return None

        except Exception as e:
            logger.error(
                f"❌ Error looking up processed file by source table: {str(e)}"
            )
            import traceback

            logger.error(f"❌ Stack trace: {traceback.format_exc()}")
            return None

    async def _lookup_processed_file_legacy(
        self, migration_id: str, table_name: str, file_name: str
    ) -> str:
        """Legacy lookup method for backward compatibility."""

        try:
            # Access the source data table
            source_table = self.dynamodb.Table(config.source_data_table)

            # Filter records by migration_id
            response = source_table.scan(
                FilterExpression="migration_id = :migration_id",
                ExpressionAttributeValues={":migration_id": migration_id},
            )

            files = response.get("Items", [])
            logger.info(
                f"📄 Legacy lookup: Found {len(files)} files in migration {migration_id}"
            )

            # Find the file that matches our table/file name
            for file_item in files:
                file_name_from_db = file_item.get("file_name", "")

                # Match by table name (remove .csv and common prefixes/suffixes)
                clean_file_name = (
                    file_name_from_db.replace(".csv", "")
                    .replace("source_", "")
                    .replace("target_", "")
                )

                if (
                    clean_file_name == table_name
                    or file_name_from_db == file_name
                    or table_name in clean_file_name
                    or clean_file_name in table_name
                ):
                    if "processed_path" in file_item:
                        processed_s3_key = file_item["processed_path"]
                        processed_path = f"s3://{config.s3_bucket}/{processed_s3_key}"
                        logger.info(f"✅ Legacy lookup found: {processed_path}")
                        return processed_path

            return None

        except Exception as e:
            logger.error(f"❌ Error in legacy lookup: {str(e)}")
            return None

    async def get_generated_files(self, migration_id: str) -> List[Dict[str, Any]]:
        """Get generated files from code generation database (replaces HTTP calls)."""

        try:
            # Access the code generation table to get generated files
            code_gen_table_name = config.code_gen_table
            code_gen_table = self.dynamodb.Table(code_gen_table_name)

            logger.info(
                f"Fetching generated files from database for migration {migration_id}"
            )

            # Get the code generation job record (migration_id = job_id)
            response = code_gen_table.get_item(Key={"job_id": migration_id})

            if "Item" not in response:
                logger.warning(
                    f"No code generation record found for migration {migration_id}"
                )
                return []

            job_record = response["Item"]
            generated_files = job_record.get("generated_files", [])

            # Convert Decimal objects to standard Python types
            generated_files = self._convert_decimals(generated_files)

            logger.info(
                f"Retrieved {len(generated_files)} generated files for migration {migration_id}"
            )

            return generated_files

        except Exception as e:
            logger.error(f"Error fetching generated files from database: {str(e)}")
            return []

    async def add_table_mapping(
        self,
        job_id: str,
        etl_file_name: str,
        target_table_name: str,
        source_table_name: str,
        source_file_name: str = None,
    ):
        """Add table mapping to code generation table for execution lookup."""

        try:
            # Access the code generation table
            code_gen_table = self.dynamodb.Table(config.code_gen_table)

            logger.info(
                f"🔄 Adding table mapping for job {job_id}: {etl_file_name} -> {source_table_name} -> {target_table_name}"
            )

            # Create mapping record
            mapping = {
                "etl_file_name": etl_file_name,
                "target_table_name": target_table_name,
                "source_table_name": source_table_name,
            }

            if source_file_name:
                mapping["source_file_name"] = source_file_name

            # Get existing record or create new one
            try:
                response = code_gen_table.get_item(Key={"job_id": job_id})

                if "Item" in response:
                    # Update existing record
                    existing_mappings = response["Item"].get("table_mappings", [])

                    # Check if mapping already exists
                    mapping_exists = False
                    for i, existing_mapping in enumerate(existing_mappings):
                        if existing_mapping.get("etl_file_name") == etl_file_name:
                            # Update existing mapping
                            existing_mappings[i] = mapping
                            mapping_exists = True
                            logger.info(
                                f"📋 Updated existing mapping for {etl_file_name}"
                            )
                            break

                    if not mapping_exists:
                        # Add new mapping
                        existing_mappings.append(mapping)
                        logger.info(f"📋 Added new mapping for {etl_file_name}")

                    # Update the record
                    code_gen_table.update_item(
                        Key={"job_id": job_id},
                        UpdateExpression="SET table_mappings = :mappings",
                        ExpressionAttributeValues={":mappings": existing_mappings},
                    )
                else:
                    # Create new record with initial mapping
                    code_gen_table.put_item(
                        Item={
                            "job_id": job_id,
                            "table_mappings": [mapping],
                            "created_at": datetime.utcnow().isoformat(),
                            "updated_at": datetime.utcnow().isoformat(),
                        }
                    )
                    logger.info(
                        f"📋 Created new code gen record with mapping for {etl_file_name}"
                    )

                logger.info(
                    f"✅ Successfully saved table mapping: {etl_file_name} -> {source_table_name} -> {target_table_name}"
                )
                return True

            except Exception as e:
                logger.error(f"❌ Error updating code generation table: {str(e)}")
                raise

        except Exception as e:
            logger.error(f"❌ Failed to add table mapping: {str(e)}")
            raise

    def _convert_decimals(self, obj):
        """Convert DynamoDB Decimal objects to standard Python numeric types."""
        if isinstance(obj, Decimal):
            if obj % 1 == 0:
                return int(obj)
            return float(obj)
        elif isinstance(obj, dict):
            return {key: self._convert_decimals(value) for key, value in obj.items()}
        elif isinstance(obj, list):
            return [self._convert_decimals(item) for item in obj]
        return obj


# Global database instance
def get_database() -> ExecutionDatabase:
    """Get database instance."""
    return ExecutionDatabase()
