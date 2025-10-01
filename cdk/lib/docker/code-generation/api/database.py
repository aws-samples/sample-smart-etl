import logging
from datetime import datetime
from typing import Dict, Any, List, Optional
from decimal import Decimal
import boto3
import boto3.dynamodb.conditions
from shared.config import config

logger = logging.getLogger(__name__)


def float_to_decimal(obj):
    """Convert float values to Decimal for DynamoDB compatibility."""
    if isinstance(obj, float):
        return Decimal(str(obj))
    elif isinstance(obj, dict):
        return {k: float_to_decimal(v) for k, v in obj.items()}
    elif isinstance(obj, list):
        return [float_to_decimal(i) for i in obj]
    return obj


class AgentToolsJobDatabase:
    """Database layer for Agents as Tools job tracking and status management."""

    def __init__(self, table_name: str = None, is_local: bool = None):
        """Initialize database connection."""
        self.table_name = table_name or config.dynamodb_table
        self.is_local = is_local if is_local is not None else config.use_localstack

        # Configure DynamoDB client
        if self.is_local:
            self.dynamodb = boto3.resource(
                "dynamodb",
                endpoint_url=config.localstack_endpoint,
                region_name="us-east-1",  # LocalStack uses us-east-1
                aws_access_key_id="test",
                aws_secret_access_key="test",
            )
        else:
            self.dynamodb = boto3.resource("dynamodb", **config.get_aws_config())

        self.table = self.dynamodb.Table(self.table_name)
        self.migrations_table = self.dynamodb.Table(config.dynamodb_migrations_table)
        logger.info(f"Agents as Tools Job Database initialized: {self.table_name}")
        logger.info(f"ETL Status table initialized: {config.dynamodb_migrations_table}")

    async def create_job_record(
        self, job_id: str, request_data: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Create a new job record in DynamoDB."""

        try:
            timestamp = datetime.utcnow().isoformat()

            job_record = {
                "job_id": job_id,
                "status": "pending",
                "created_at": timestamp,
                "updated_at": timestamp,
                # Request parameters
                "source_schema_path": request_data.get("source_schema_path"),
                "target_schema_path": request_data.get("target_schema_path"),
                "migration_mapping_path": request_data.get("migration_mapping_path"),
                "output_format": request_data.get("output_format", "python"),
                "generate_tests": request_data.get("generate_tests", True),
                "include_validation": request_data.get("include_validation", True),
                # Progress tracking
                "current_phase": "initializing",
                "overall_progress": 0.0,
                "current_step": "Job created, waiting to start",
                # Agents as Tools specific tracking
                "orchestrator_status": "pending",
                "agent_executions": [],
                "current_agent": None,
                # Results tracking
                "generated_files": [],
                "validation_results": None,
                "processing_stats": {
                    "pipeline_type": "Agents as Tools",
                    "tables_identified": 0,
                    "files_generated": 0,
                    "validation_score": 0,
                    "agents_completed": 0,
                    "total_agents": 6,
                },
                # Error tracking
                "error_message": None,
                "error_details": None,
            }

            # Convert floats to Decimal for DynamoDB compatibility
            job_record_converted = float_to_decimal(job_record)

            self.table.put_item(Item=job_record_converted)
            logger.info(f"✅ Created job record: {job_id}")

            return job_record

        except Exception as e:
            logger.error(f"❌ Failed to create job record {job_id}: {str(e)}")
            raise

    async def get_job_record(self, job_id: str) -> Optional[Dict[str, Any]]:
        """Get job record from DynamoDB."""

        try:
            response = self.table.get_item(Key={"job_id": job_id})

            if "Item" in response:
                logger.info(f"✅ Found code generation job record: {job_id}")
                return response["Item"]
            else:
                logger.warning(f"⚠️ Code generation job not found: {job_id}")
                return None

        except Exception as e:
            logger.error(f"❌ Failed to get job record {job_id}: {str(e)}")
            raise

    async def update_job_status(
        self,
        job_id: str,
        status: str = None,
        current_step: str = None,
        progress: float = None,
        current_agent: str = None,
        processing_stats: Dict[str, Any] = None,
        **kwargs,
    ) -> Dict[str, Any]:
        """Update job status and progress with proper processing_stats merging."""

        try:
            timestamp = datetime.utcnow().isoformat()

            # Handle processing_stats merging separately to avoid overwriting
            if processing_stats:
                # Get current record to merge stats properly
                current_record = await self.get_job_record(job_id)
                if current_record and "processing_stats" in current_record:
                    existing_stats = dict(current_record["processing_stats"])
                    existing_stats.update(processing_stats)
                    processing_stats = existing_stats

                logger.info(
                    f"📊 Merging processing stats for {job_id}: {processing_stats}"
                )

            # Build update expression dynamically
            expression_names = {}
            expression_values = {":timestamp": timestamp}

            update_expression = "SET updated_at = :timestamp"

            if status is not None:
                update_expression += ", #status = :status"
                expression_names["#status"] = "status"
                expression_values[":status"] = status

            if current_step:
                update_expression += ", current_step = :current_step"
                expression_values[":current_step"] = current_step

            if progress is not None:
                update_expression += ", overall_progress = :progress"
                expression_values[":progress"] = progress

            if current_agent:
                update_expression += ", current_agent = :current_agent"
                expression_values[":current_agent"] = current_agent

            if processing_stats:
                update_expression += ", processing_stats = :processing_stats"
                expression_values[":processing_stats"] = processing_stats

            # Add any additional fields from kwargs (except processing_stats which we handled above)
            for key, value in kwargs.items():
                if key != "processing_stats" and value is not None:
                    param_key = f":{key}"
                    update_expression += f", {key} = {param_key}"
                    expression_values[param_key] = value

            # Convert floats to Decimal for DynamoDB compatibility
            expression_values = float_to_decimal(expression_values)

            # Prepare update item parameters
            update_params = {
                "Key": {"job_id": job_id},
                "UpdateExpression": update_expression,
                "ExpressionAttributeValues": expression_values,
                "ReturnValues": "ALL_NEW",
            }

            # Only add ExpressionAttributeNames if it's not empty
            if expression_names:
                update_params["ExpressionAttributeNames"] = expression_names

            # Update the record
            response = self.table.update_item(**update_params)

            updated_record = response["Attributes"]
            logger.info(f"📊 Updated job status: {job_id} -> {status or 'same'}")
            if processing_stats:
                logger.info(f"📈 Updated processing stats: {processing_stats}")

            return updated_record

        except Exception as e:
            logger.error(f"❌ Failed to update job status {job_id}: {str(e)}")
            raise

    async def update_job_progress(
        self,
        job_id: str,
        current_step: str = None,
        progress: float = None,
        current_agent: str = None,
    ) -> Dict[str, Any]:
        """Convenience method to update job progress (calls update_job_status)."""

        return await self.update_job_status(
            job_id=job_id,
            current_step=current_step,
            progress=progress,
            current_agent=current_agent,
        )

    async def update_agent_execution(
        self, job_id: str, agent_name: str, status: str, result_summary: str = None
    ) -> Dict[str, Any]:
        """Update agent execution status."""

        try:
            # Get current record to update agent executions
            job_record = await self.get_job_record(job_id)
            if not job_record:
                raise ValueError(f"Job {job_id} not found")

            # Add/update agent execution
            agent_executions = job_record.get("agent_executions", [])

            # Find existing execution or create new one
            execution_found = False
            for execution in agent_executions:
                if execution.get("agent_name") == agent_name:
                    execution["status"] = status
                    execution["updated_at"] = datetime.utcnow().isoformat()
                    if result_summary:
                        execution["result_summary"] = result_summary
                    execution_found = True
                    break

            if not execution_found:
                agent_executions.append(
                    {
                        "agent_name": agent_name,
                        "status": status,
                        "started_at": datetime.utcnow().isoformat(),
                        "updated_at": datetime.utcnow().isoformat(),
                        "result_summary": result_summary or "",
                    }
                )

            # Update processing stats
            processing_stats = job_record.get("processing_stats", {})
            completed_agents = len(
                [e for e in agent_executions if e.get("status") == "completed"]
            )
            processing_stats["agents_completed"] = completed_agents

            return await self.update_job_status(
                job_id,
                None,
                agent_executions=agent_executions,
                processing_stats=processing_stats,
                current_agent=agent_name if status == "running" else None,
            )

        except Exception as e:
            logger.error(f"❌ Failed to update agent execution {job_id}: {str(e)}")
            raise

    async def add_generated_file(
        self, job_id: str, file_info: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Add a generated file to the job record."""

        try:
            # Get current record to update files list
            job_record = await self.get_job_record(job_id)
            if not job_record:
                raise ValueError(f"Job {job_id} not found")

            # Add new file to the list
            generated_files = job_record.get("generated_files", [])
            generated_files.append(file_info)

            # Update processing stats
            processing_stats = job_record.get("processing_stats", {})
            processing_stats["files_generated"] = len(generated_files)

            return await self.update_job_status(
                job_id,
                None,
                generated_files=generated_files,
                processing_stats=processing_stats,
            )

        except Exception as e:
            logger.error(f"❌ Failed to add generated file {job_id}: {str(e)}")
            raise

    async def add_table_mapping(
        self,
        job_id: str,
        etl_file_name: str,
        target_table_name: str,
        source_table_name: str,
        source_file_name: str = None,
    ) -> Dict[str, Any]:
        """Add source-to-target table mapping for code execution lookup."""

        try:
            # Get current record to update table mappings
            job_record = await self.get_job_record(job_id)
            if not job_record:
                raise ValueError(f"Job {job_id} not found")

            # Initialize table mappings if not exists
            table_mappings = job_record.get("table_mappings", [])

            # Create new mapping entry
            mapping_entry = {
                "etl_file_name": etl_file_name,
                "target_table_name": target_table_name,
                "source_table_name": source_table_name,
                "source_file_name": source_file_name or f"{source_table_name}.csv",
                "created_at": datetime.utcnow().isoformat(),
            }

            # Check if mapping already exists and update, otherwise add
            mapping_found = False
            for mapping in table_mappings:
                if mapping.get("etl_file_name") == etl_file_name:
                    mapping.update(mapping_entry)
                    mapping_found = True
                    break

            if not mapping_found:
                table_mappings.append(mapping_entry)

            logger.info(
                f"📋 Added table mapping for {job_id}: {etl_file_name} -> {source_table_name} -> {target_table_name}"
            )

            return await self.update_job_status(
                job_id, None, table_mappings=table_mappings
            )

        except Exception as e:
            logger.error(f"❌ Failed to add table mapping {job_id}: {str(e)}")
            raise

    async def get_table_mappings(self, job_id: str) -> List[Dict[str, Any]]:
        """Get all table mappings for a job."""

        try:
            job_record = await self.get_job_record(job_id)
            if not job_record:
                return []

            table_mappings = job_record.get("table_mappings", [])
            logger.info(
                f"📋 Retrieved {len(table_mappings)} table mappings for job {job_id}"
            )

            return table_mappings

        except Exception as e:
            logger.error(f"❌ Failed to get table mappings {job_id}: {str(e)}")
            return []

    async def mark_job_completed(
        self,
        job_id: str,
        validation_results: Dict[str, Any] = None,
        download_url: str = None,
        processing_stats: Dict[str, Any] = None,
    ) -> Dict[str, Any]:
        """Mark job as completed with final results."""

        try:
            # Get current record to ensure we have all agent executions marked as completed
            job_record = await self.get_job_record(job_id)
            if job_record:
                # Mark all agent executions as completed
                agent_executions = job_record.get("agent_executions", [])
                for execution in agent_executions:
                    if execution.get("status") == "running":
                        execution["status"] = "completed"
                        execution["updated_at"] = datetime.utcnow().isoformat()
                        execution["result_summary"] = (
                            execution.get("result_summary")
                            or "Agent completed successfully"
                        )

            completion_data = {
                "status": "completed",
                "completed_at": datetime.utcnow().isoformat(),
                "current_step": "Job completed successfully",
                "overall_progress": 100.0,
                "orchestrator_status": "completed",
                "current_agent": "completed",
            }

            if validation_results:
                completion_data["validation_results"] = validation_results

            if download_url:
                completion_data["download_url"] = download_url

            if processing_stats:
                completion_data["processing_stats"] = processing_stats

            if job_record and agent_executions:
                completion_data["agent_executions"] = agent_executions

            # NEW: Populate ExecutionMetadata table for reliable execution file linking
            await self._populate_execution_metadata(job_id)

            return await self.update_job_status(job_id, **completion_data)

        except Exception as e:
            logger.error(f"❌ Failed to mark job completed {job_id}: {str(e)}")
            raise

    async def mark_job_failed(
        self, job_id: str, error_message: str, error_details: Dict[str, Any] = None
    ) -> Dict[str, Any]:
        """Mark job as failed with error information."""

        try:
            failure_data = {
                "status": "failed",
                "current_step": "Job failed",
                "error_message": error_message,
                "error_details": error_details or {},
                "orchestrator_status": "failed",
            }

            return await self.update_job_status(job_id, **failure_data)

        except Exception as e:
            logger.error(f"❌ Failed to mark job failed {job_id}: {str(e)}")
            raise

    async def _populate_execution_metadata(self, job_id: str):
        """Populate ExecutionMetadata table with ETL file to source file mappings."""

        try:
            logger.info(f"📋 Populating ExecutionMetadata table for migration {job_id}")

            # Get job record with table mappings
            job_record = await self.get_job_record(job_id)
            if not job_record:
                logger.warning(
                    f"⚠️  Job {job_id} not found, cannot populate ExecutionMetadata"
                )
                return

            table_mappings = job_record.get("table_mappings", [])
            if not table_mappings:
                logger.warning(f"⚠️  No table mappings found for job {job_id}")
                return

            # Access ExecutionMetadata and SourceDataAnalysisProcessing tables
            execution_metadata_table = self.dynamodb.Table(
                config.execution_metadata_table
            )
            source_data_table = self.dynamodb.Table(config.source_data_table)

            # Get all source files for this migration
            response = source_data_table.scan(
                FilterExpression=boto3.dynamodb.conditions.Attr("migration_id").eq(
                    job_id
                )
            )

            source_files = response.get("Items", [])
            logger.info(
                f"📄 Found {len(source_files)} source files for migration {job_id}"
            )

            # Process each table mapping
            metadata_records_created = 0

            for mapping in table_mappings:
                etl_file_name = mapping.get("etl_file_name", "")
                target_table_name = mapping.get("target_table_name", "")
                source_table_name = mapping.get("source_table_name", "")
                source_file_name = mapping.get("source_file_name", "")

                if not etl_file_name:
                    logger.warning(f"⚠️  No ETL file name in mapping: {mapping}")
                    continue

                logger.info(
                    f"📋 Processing mapping: {etl_file_name} -> {source_table_name}"
                )

                # Find matching source file
                matched_source_file = None
                for source_file in source_files:
                    file_name = source_file.get("file_name", "")
                    processed_path = source_file.get("processed_path", "")

                    # Enhanced matching logic
                    file_name_clean = file_name.replace(".csv", "").lower()
                    source_table_clean = source_table_name.lower()
                    source_file_clean = source_file_name.replace(".csv", "").lower()

                    # Match by multiple strategies
                    if (
                        file_name_clean == source_table_clean
                        or file_name_clean == source_file_clean
                        or source_table_clean in file_name_clean
                        or source_file_clean in file_name_clean
                        or file_name_clean in source_table_clean
                    ):
                        if processed_path:
                            matched_source_file = source_file
                            logger.info(
                                f"✅ Matched source file: {file_name} -> {processed_path}"
                            )
                            break

                if not matched_source_file:
                    logger.warning(
                        f"⚠️  No matching source file found for {etl_file_name} -> {source_table_name}"
                    )
                    continue

                # Create ExecutionMetadata record
                metadata_record = {
                    "migration_id": job_id,
                    "etl_file_name": etl_file_name,
                    "source_file_id": matched_source_file.get("file_id", ""),
                    "source_file_name": matched_source_file.get("file_name", ""),
                    "source_processed_path": matched_source_file.get(
                        "processed_path", ""
                    ),
                    "target_table_name": target_table_name,
                    "target_schema_path": job_record.get("target_schema_path", ""),
                    "created_at": datetime.utcnow().isoformat(),
                    "updated_at": datetime.utcnow().isoformat(),
                }

                try:
                    execution_metadata_table.put_item(Item=metadata_record)
                    metadata_records_created += 1
                    logger.info(
                        f"✅ Created ExecutionMetadata record: {etl_file_name} -> {matched_source_file.get('processed_path')}"
                    )

                except Exception as e:
                    logger.error(
                        f"❌ Failed to create ExecutionMetadata record for {etl_file_name}: {str(e)}"
                    )

            logger.info(
                f"🎉 ExecutionMetadata population complete: {metadata_records_created}/{len(table_mappings)} records created"
            )

        except Exception as e:
            logger.error(
                f"❌ Failed to populate ExecutionMetadata table for {job_id}: {str(e)}"
            )
            import traceback

            logger.error(f"❌ Stack trace: {traceback.format_exc()}")
            # Don't raise - this is supplementary functionality that shouldn't break job completion

    async def list_jobs(
        self, status_filter: str = None, limit: int = 50
    ) -> List[Dict[str, Any]]:
        """List jobs with optional status filter."""

        try:
            if status_filter:
                response = self.table.scan(
                    FilterExpression=boto3.dynamodb.conditions.Attr("status").eq(
                        status_filter
                    ),
                    Limit=limit,
                )
            else:
                response = self.table.scan(Limit=limit)

            jobs = response.get("Items", [])

            # Sort by created_at (newest first)
            jobs.sort(key=lambda x: x.get("created_at", ""), reverse=True)

            logger.info(
                f"📋 Retrieved {len(jobs)} jobs"
                + (f" with status '{status_filter}'" if status_filter else "")
            )
            return jobs

        except Exception as e:
            logger.error(f"❌ Failed to list jobs: {str(e)}")
            raise

    async def get_etl_status_record(
        self, migration_id: str
    ) -> Optional[Dict[str, Any]]:
        """Get ETL status record from migrations table to retrieve schema_id."""

        try:
            # Use Query since the table has both partition key (id) and sort key (created)
            response = self.migrations_table.query(
                KeyConditionExpression=boto3.dynamodb.conditions.Key("id").eq(
                    migration_id
                )
            )

            if response["Items"]:
                # Get the most recent record (should only be one per migration_id)
                etl_record = response["Items"][0]
                logger.info(f"✅ Found ETL status record: {migration_id}")
                return etl_record
            else:
                logger.warning(f"⚠️ ETL status record not found: {migration_id}")
                return None

        except Exception as e:
            logger.error(f"❌ Failed to get ETL status record {migration_id}: {str(e)}")
            raise

    async def delete_job(self, job_id: str) -> bool:
        """Delete a job record."""

        try:
            # Check if job exists and is not active
            job_record = await self.get_job_record(job_id)
            if not job_record:
                raise ValueError(f"Job {job_id} not found")

            status = job_record.get("status", "unknown")
            if status in ["pending", "processing"]:
                raise ValueError(
                    f"Cannot delete active job {job_id} with status '{status}'"
                )

            # Delete the record
            self.table.delete_item(Key={"job_id": job_id})
            logger.info(f"🗑️ Deleted job record: {job_id}")

            return True

        except Exception as e:
            logger.error(f"❌ Failed to delete job {job_id}: {str(e)}")
            raise


# Global database instance
_database_instance = None


def get_database() -> AgentToolsJobDatabase:
    """Get global database instance (singleton pattern)."""
    global _database_instance

    if _database_instance is None:
        _database_instance = AgentToolsJobDatabase()

    return _database_instance
