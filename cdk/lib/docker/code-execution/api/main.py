from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import uuid
import logging
import asyncio
import httpx
from datetime import datetime
from typing import Dict, Any
import json
import decimal

from shared.models import (
    ExecutionRequest,
    ExecutionResponse,
    ExecutionStatusResponse,
    ExecutionStatus,
)
from api.database import get_database
from shared.config import config
from shared.environment import env_config, service_registry, LoggingStrategy

# Initialize logging strategy
log_strategy = LoggingStrategy(env_config, "api")

# Configure logging
logging.basicConfig(
    level=getattr(logging, env_config.get_log_level()),
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)

logger = logging.getLogger(__name__)


def convert_decimals(obj):
    """Convert DynamoDB Decimal objects and type descriptors to standard Python types for JSON serialization."""
    if isinstance(obj, decimal.Decimal):
        if obj % 1 == 0:
            return int(obj)
        return float(obj)
    elif isinstance(obj, dict):
        # Handle DynamoDB type descriptors like {"S": "value"}, {"N": "123"}, {"M": {...}}, {"L": [...]}
        if len(obj) == 1:
            key, value = next(iter(obj.items()))
            if key == "S":  # String
                return str(value)
            elif key == "N":  # Number
                try:
                    if "." in str(value):
                        return float(value)
                    return int(value)
                except (ValueError, TypeError):
                    return value
            elif key == "BOOL":  # Boolean
                return bool(value)
            elif key == "M":  # Map
                return {k: convert_decimals(v) for k, v in value.items()}
            elif key == "L":  # List
                return [convert_decimals(item) for item in value]
            elif key == "SS":  # String Set
                return list(value)
            elif key == "NS":  # Number Set
                return [float(x) if "." in str(x) else int(x) for x in value]
            elif key == "NULL":  # Null
                return None

        # Regular dictionary - recursively convert values
        return {key: convert_decimals(value) for key, value in obj.items()}
    elif isinstance(obj, list):
        return [convert_decimals(item) for item in obj]
    return obj


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    logger.info("🚀 Starting ETL Code Execution API Service")
    yield
    logger.info("👋 Shutting down ETL Code Execution API Service")


# Create FastAPI app
app = FastAPI(
    title="ETL Code Execution API",
    description="API service for executing generated ETL pandas code",
    version="1.0.0",
    lifespan=lifespan,
)

# Add CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Get database instance
database = get_database()


async def trigger_executor(execution_id: str, request: ExecutionRequest):
    """Trigger the pandas executor service to process the execution (non-blocking)."""

    try:
        log_strategy.debug(f"Triggering pandas executor for execution {execution_id}")

        # Get execution record to get paths
        execution_record = await database.get_execution_record(execution_id)
        if not execution_record:
            log_strategy.log_error(f"Execution record not found: {execution_id}")
            return

        # Create request payload
        payload = {
            "execution_id": execution_id,
            "migration_id": request.migration_id,
            "file_name": request.file_name,
            "table_name": request.table_name,
            "input_path": execution_record["input_path"],
            "output_path": execution_record["output_path"],
            "log_path": execution_record["log_path"],
            "resource_config": {
                "memory_mb": execution_record["memory_mb"],
                "cpu_cores": execution_record["cpu_cores"],
                "timeout_seconds": execution_record["timeout_seconds"],
            },
        }

        # Make non-blocking HTTP request to executor service
        timeout = httpx.Timeout(timeout=30.0)
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                f"{service_registry.executor_url}/execute", json=payload
            )

            if response.status_code == 200:
                log_strategy.debug(f"Executor accepted execution {execution_id}")
            else:
                log_strategy.log_error(
                    f"Executor rejected execution {response.status_code}: {response.text}",
                    execution_id,
                )
                await database.mark_execution_failed(
                    execution_id,
                    f"Executor rejected execution: HTTP {response.status_code}",
                    {"response_text": response.text},
                )

    except httpx.TimeoutException:
        log_strategy.debug(
            f"Executor request timed out for execution {execution_id} - this is normal for long-running executions"
        )

    except Exception as e:
        log_strategy.log_error(
            f"Failed to communicate with executor for execution {execution_id}: {str(e)}"
        )
        await database.mark_execution_failed(
            execution_id,
            f"Failed to reach executor: {str(e)}",
            {"error_type": "communication_error"},
        )


@app.post("/code-execution/executions/start", response_model=ExecutionResponse)
async def start_execution(request: ExecutionRequest):
    """Start executing a generated ETL file."""

    try:
        # Generate unique execution ID
        execution_id = str(uuid.uuid4())

        logger.info(f"🚀 API received execution request - Execution ID: {execution_id}")
        logger.info(f"📁 Migration: {request.migration_id}")
        logger.info(f"📁 File: {request.file_name}")
        logger.info(f"📁 Table: {request.table_name}")

        try:
            # Create execution record in database
            logger.info(f"🔄 Creating execution record in database...")
            execution_record_obj = await database.create_execution_record(
                execution_id, request.dict()
            )

            if execution_record_obj is None:
                logger.error(f"❌ Database create_execution_record returned None")
                raise HTTPException(
                    status_code=500,
                    detail="Failed to create execution record - database returned None",
                )

            logger.info(
                f"✅ Database returned execution record object: {type(execution_record_obj)}"
            )

            # Convert ExecutionRecord to dict for easier access
            execution_record = {
                "input_path": execution_record_obj.input_path,
                "output_path": execution_record_obj.output_path,
                "log_path": execution_record_obj.log_path,
            }

            logger.info(
                f"✅ Created execution record for {execution_id} with paths: input={execution_record['input_path']}, output={execution_record['output_path']}"
            )

        except Exception as e:
            logger.error(f"❌ Failed to create execution record: {str(e)}")
            logger.error(f"❌ Exception type: {type(e)}")
            raise HTTPException(
                status_code=500, detail=f"Failed to create execution record: {str(e)}"
            )

        # Trigger executor in background
        asyncio.create_task(trigger_executor(execution_id, request))

        # Return immediate response
        logger.info(f"✅ API returning execution_id {execution_id} - executor started")

        return ExecutionResponse(
            execution_id=execution_id,
            status=ExecutionStatus.QUEUED,
            created_at=datetime.utcnow(),
            migration_id=request.migration_id,
            file_name=request.file_name,
            table_name=request.table_name,
            input_path=execution_record["input_path"],
            output_path=execution_record["output_path"],
            log_path=execution_record.get("log_path"),
            estimated_duration=config.max_execution_time,
        )

    except Exception as e:
        logger.error(f"❌ API error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get(
    "/code-execution/executions/{execution_id}/status",
    response_model=ExecutionStatusResponse,
)
async def get_execution_status(execution_id: str):
    """Get execution status from database."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        return ExecutionStatusResponse(
            execution_id=execution_id,
            status=ExecutionStatus(execution_record.get("status", "unknown")),
            progress=float(execution_record.get("progress", 0.0)),
            current_step=execution_record.get("current_step", "Processing..."),
            created_at=datetime.fromisoformat(execution_record.get("created_at")),
            updated_at=datetime.fromisoformat(execution_record.get("updated_at")),
            started_at=datetime.fromisoformat(execution_record["started_at"])
            if execution_record.get("started_at")
            else None,
            completed_at=datetime.fromisoformat(execution_record["completed_at"])
            if execution_record.get("completed_at")
            else None,
            estimated_completion=None,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error getting execution status: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-execution/executions/migration/{migration_id}")
async def get_migration_executions(migration_id: str):
    """Get all executions for a migration with generated files from database."""

    try:
        # Get generated files from database (more reliable than HTTP calls)
        generated_files = await database.get_generated_files(migration_id)

        logger.info(
            f"📁 Retrieved {len(generated_files)} generated files from database for migration {migration_id}"
        )

        # Get execution records for this migration - SHOW ALL EXECUTION HISTORY
        execution_records = await database.get_migration_executions(migration_id)

        logger.info(
            f"🔍 Found {len(execution_records)} total execution records for migration {migration_id}"
        )

        # Sort ALL execution records by created_at descending (newest first) for execution history
        def get_created_at(record):
            created_at = record.get("created_at", "1970-01-01T00:00:00")
            try:
                from datetime import datetime

                # Handle various ISO formats
                if created_at.endswith("Z"):
                    created_at = created_at.replace("Z", "+00:00")
                elif "+" not in created_at and "T" in created_at:
                    created_at = created_at + "+00:00"

                parsed_dt = datetime.fromisoformat(created_at)
                return parsed_dt
            except Exception as e:
                logger.warning(
                    f"⚠️ Failed to parse datetime '{created_at}' for execution {record.get('execution_id', 'unknown')}: {e}"
                )
                return datetime.min

        # Sort all execution records by creation time (newest first) - EXECUTION HISTORY VIEW
        sorted_execution_records = sorted(
            execution_records, key=get_created_at, reverse=True
        )

        logger.info(
            f"📋 Execution history (showing all {len(sorted_execution_records)} attempts):"
        )
        for i, record in enumerate(sorted_execution_records):
            execution_id = record.get("execution_id", "unknown")
            table_name = record.get("table_name", "unknown")
            status = record.get("status", "unknown")
            created_at = record.get("created_at", "unknown")
            logger.info(
                f"� {i + 1}. {table_name} - {execution_id[:8]}... - {status} - {created_at}"
            )

        # Filter out non-executable files (like requirements.txt)
        executable_files = [
            file
            for file in generated_files
            if file["name"].endswith(".py")
            and file["name"] != "requirements.txt"
            and not file["name"].startswith("__")  # Also filter out __init__.py etc.
        ]

        logger.info(f"🔍 Found {len(executable_files)} executable files")
        for file in executable_files:
            logger.info(
                f"🔍 File: {file.get('name')} - Size: {file.get('size', 'unknown')} - Generated: {file.get('generated_at', 'unknown')}"
            )

        # SEPARATE: Available Files (unique per table) vs Execution History (all attempts)

        # 1. Build UNIQUE AVAILABLE FILES with latest execution status per table
        from collections import defaultdict

        grouped_records = defaultdict(list)
        for record in execution_records:
            grouped_records[record["table_name"]].append(record)

        # Get latest execution per table for "Available ETL Files" section
        available_files = []
        for file in executable_files:
            table_name = file["name"].replace("_etl.py", "")

            # Find latest execution for this table
            latest_execution = None
            if table_name in grouped_records:

                def get_created_at(record):
                    created_at = record.get("created_at", "1970-01-01T00:00:00")
                    try:
                        from datetime import datetime

                        if created_at.endswith("Z"):
                            created_at = created_at.replace("Z", "+00:00")
                        elif "+" not in created_at and "T" in created_at:
                            created_at = created_at + "+00:00"
                        return datetime.fromisoformat(created_at)
                    except:
                        return datetime.min

                # Get the most recent execution for this table
                latest_execution = max(grouped_records[table_name], key=get_created_at)

            if latest_execution:
                progress_value = latest_execution.get("progress", 0.0)
                if isinstance(progress_value, decimal.Decimal):
                    progress_value = float(progress_value)

                # Parse metrics JSON field to get comprehensive execution data
                metrics = {}
                try:
                    metrics_str = latest_execution.get("metrics", "{}")
                    if isinstance(metrics_str, str):
                        metrics = json.loads(metrics_str)
                    elif isinstance(metrics_str, dict):
                        metrics = metrics_str
                except (json.JSONDecodeError, TypeError) as e:
                    logger.warning(
                        f"⚠️ Failed to parse metrics for execution {latest_execution.get('execution_id')}: {e}"
                    )
                    metrics = {}

                file_info = {
                    "execution_id": latest_execution["execution_id"],
                    "file_name": file["name"],
                    "table_name": table_name,
                    "execution_status": latest_execution["status"],
                    "progress": progress_value,
                    "current_step": latest_execution.get("current_step", ""),
                    "input_path": latest_execution["input_path"],
                    "output_path": latest_execution["output_path"],
                    "log_path": latest_execution.get("log_path"),
                    "created_at": latest_execution["created_at"],
                    "updated_at": latest_execution["updated_at"],
                    # Get metrics from the metrics JSON field (where executor saves them)
                    "rows_processed": metrics.get(
                        "rows_processed", latest_execution.get("rows_processed", 0)
                    ),
                    "execution_time": metrics.get(
                        "execution_time_seconds",
                        latest_execution.get("execution_time_seconds", 0),
                    ),
                    "input_file_size": metrics.get("input_file_size", 0),
                    "output_file_size": metrics.get("output_file_size", 0),
                    "processing_rate": metrics.get(
                        "processing_rate_rows_per_second", 0
                    ),
                    "file_preview": metrics.get("file_preview", {}),
                    "can_execute": latest_execution["status"]
                    not in ["running", "queued"],
                    "file_info": file,
                    "error_message": latest_execution.get("error_message"),
                    "can_retry": latest_execution["status"] == "failed",
                    # Add AI analysis fields
                    "ai_analysis": latest_execution.get("ai_analysis"),
                    "failure_recommendations": latest_execution.get(
                        "failure_recommendations"
                    ),
                }
            else:
                # No execution yet for this file
                file_info = {
                    "execution_id": None,
                    "file_name": file["name"],
                    "table_name": table_name,
                    "execution_status": "not_started",
                    "progress": 0.0,
                    "current_step": "Ready to execute",
                    "input_path": f"s3://{config.s3_bucket}/{migration_id}/source/{table_name}.csv",
                    "output_path": f"s3://{config.s3_bucket}/{migration_id}/processed/{table_name}.csv",
                    "log_path": f"s3://{config.s3_bucket}/{migration_id}/logs/{table_name}_execution.log",
                    "created_at": None,
                    "updated_at": None,
                    "rows_processed": 0,
                    "execution_time": 0,
                    "can_execute": True,
                    "file_info": file,
                    "error_message": None,
                    "can_retry": False,
                }

            available_files.append(file_info)

        # 2. Build ALL EXECUTION HISTORY for history section
        execution_history = []
        for execution_record in sorted_execution_records:
            progress_value = execution_record.get("progress", 0.0)
            if isinstance(progress_value, decimal.Decimal):
                progress_value = float(progress_value)

            # Parse metrics JSON field for comprehensive execution data
            metrics = {}
            try:
                metrics_str = execution_record.get("metrics", "{}")
                if isinstance(metrics_str, str):
                    metrics = json.loads(metrics_str)
                elif isinstance(metrics_str, dict):
                    metrics = metrics_str
            except (json.JSONDecodeError, TypeError) as e:
                logger.warning(
                    f"⚠️ Failed to parse metrics for execution {execution_record.get('execution_id')}: {e}"
                )
                metrics = {}

            table_name = execution_record.get("table_name", "")
            file_name = f"{table_name}_etl.py"

            # Find file info
            file_info = None
            for file in executable_files:
                if file["name"] == file_name:
                    file_info = file
                    break

            if not file_info:
                file_info = {"name": file_name, "size": 0, "type": "python"}

            history_entry = {
                "execution_id": execution_record["execution_id"],
                "file_name": file_info["name"],
                "table_name": table_name,
                "execution_status": execution_record["status"],
                "progress": progress_value,
                "current_step": execution_record.get("current_step", ""),
                "input_path": execution_record["input_path"],
                "output_path": execution_record["output_path"],
                "log_path": execution_record.get("log_path"),
                "created_at": execution_record["created_at"],
                "updated_at": execution_record["updated_at"],
                # Get metrics from the metrics JSON field (where executor saves them)
                "rows_processed": metrics.get(
                    "rows_processed", execution_record.get("rows_processed", 0)
                ),
                "execution_time": metrics.get(
                    "execution_time_seconds",
                    execution_record.get("execution_time_seconds", 0),
                ),
                "input_file_size": metrics.get("input_file_size", 0),
                "output_file_size": metrics.get("output_file_size", 0),
                "processing_rate": metrics.get("processing_rate_rows_per_second", 0),
                "file_preview": metrics.get("file_preview", {}),
                "can_execute": execution_record["status"] not in ["running", "queued"],
                "file_info": file_info,
                "error_message": execution_record.get("error_message"),
                "can_retry": execution_record["status"] == "failed",
            }
            execution_history.append(history_entry)

        # Calculate overall status based on available files (unique files)
        status_counts = {}
        for file_info in available_files:
            status = file_info["execution_status"]
            status_counts[status] = status_counts.get(status, 0) + 1

        overall_status = "not_started"
        if status_counts.get("failed", 0) > 0:
            overall_status = "partially_failed"
        elif status_counts.get("running", 0) > 0:
            overall_status = "running"
        elif (
            status_counts.get("completed", 0) == len(available_files)
            and len(available_files) > 0
        ):
            overall_status = "completed"
        elif status_counts.get("completed", 0) > 0:
            overall_status = "partially_completed"

        return {
            "migration_id": migration_id,
            "total_files": len(available_files),
            "executions": available_files,  # Available files (unique per table) for UI compatibility
            "execution_history": execution_history,  # All execution attempts for history section
            "overall_status": overall_status,
            "completed_count": status_counts.get("completed", 0),
            "failed_count": status_counts.get("failed", 0),
            "running_count": status_counts.get("running", 0),
            "pending_count": status_counts.get("not_started", 0)
            + status_counts.get("queued", 0),
            "last_updated": datetime.utcnow().isoformat(),
        }

    except Exception as e:
        logger.error(f"❌ Error getting migration executions: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/code-execution/executions/{execution_id}/retry")
async def retry_execution(execution_id: str):
    """Retry a failed execution."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        if execution_record["status"] not in ["failed"]:
            raise HTTPException(
                status_code=400, detail="Can only retry failed executions"
            )

        # Reset execution status
        await database.update_execution_status(
            execution_id,
            status=ExecutionStatus.QUEUED,
            progress=0.0,
            current_step="Queued for retry",
        )

        # Create execution request from record
        request = ExecutionRequest(
            migration_id=execution_record["migration_id"],
            file_name=execution_record["file_name"],
            table_name=execution_record["table_name"],
        )

        # Trigger executor
        asyncio.create_task(trigger_executor(execution_id, request))

        return {"message": "Execution retry started", "execution_id": execution_id}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error retrying execution: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/code-execution/executions/{execution_id}/cancel")
async def cancel_execution(execution_id: str):
    """Cancel a running execution."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        if execution_record["status"] not in ["running", "queued"]:
            raise HTTPException(
                status_code=400, detail="Can only cancel running or queued executions"
            )

        logger.info(f"🛑 Cancelling execution {execution_id}")

        # Mark execution as cancelled
        await database.update_execution_status(
            execution_id,
            status=ExecutionStatus.FAILED,
            progress=execution_record.get("progress", 0),
            current_step="Cancelled by user",
            metrics={
                "cancelled_at": datetime.utcnow().isoformat(),
                "cancelled_by": "user",
            },
        )

        # TODO: In a real implementation, you would also:
        # 1. Send a signal to the executor container to stop processing
        # 2. Kill the running process if possible
        # 3. Clean up any temporary resources

        logger.info(f"✅ Successfully cancelled execution {execution_id}")

        return {"message": "Execution cancelled", "execution_id": execution_id}

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error cancelling execution: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-execution/executions")
async def list_executions(limit: int = 50, status: str = None):
    """List executions from database."""

    try:
        executions = await database.list_executions(status_filter=status, limit=limit)

        return {"executions": executions, "total": len(executions)}

    except Exception as e:
        logger.error(f"❌ Error listing executions: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-execution/executions/{execution_id}/preview")
async def get_execution_preview(execution_id: str):
    """Get file preview data for a completed execution."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        if execution_record["status"] != "completed":
            raise HTTPException(
                status_code=400, detail="Can only preview completed executions"
            )

        # Parse metrics to get file preview data
        metrics = {}
        try:
            metrics_str = execution_record.get("metrics", "{}")
            if isinstance(metrics_str, str):
                metrics = json.loads(metrics_str)
            elif isinstance(metrics_str, dict):
                metrics = metrics_str
        except (json.JSONDecodeError, TypeError) as e:
            logger.warning(
                f"⚠️ Failed to parse metrics for execution {execution_id}: {e}"
            )
            metrics = {}

        file_preview = metrics.get("file_preview", {})

        if not file_preview or "data" not in file_preview:
            raise HTTPException(
                status_code=404, detail="No preview data available for this execution"
            )

        # Format preview data for UI consumption
        preview_response = {
            "execution_id": execution_id,
            "table_name": execution_record.get("table_name", "unknown"),
            "file_name": execution_record.get("file_name", "unknown"),
            "output_path": execution_record.get("output_path", ""),
            "execution_stats": {
                "rows_processed": metrics.get("rows_processed", 0),
                "execution_time_seconds": metrics.get("execution_time_seconds", 0),
                "processing_rate_rows_per_second": metrics.get(
                    "processing_rate_rows_per_second", 0
                ),
                "input_file_size": metrics.get("input_file_size", 0),
                "output_file_size": metrics.get("output_file_size", 0),
                "completed_at": metrics.get("completed_at", ""),
            },
            "preview_data": {
                "total_rows": file_preview.get("total_rows", 0),
                "total_columns": file_preview.get("total_columns", 0),
                "preview_rows": file_preview.get("preview_rows", 0),
                "columns": file_preview.get("columns", []),
                "sample_data": file_preview.get("data", []),
                "has_more_data": file_preview.get("total_rows", 0)
                > file_preview.get("preview_rows", 0),
            },
        }

        logger.info(
            f"📊 Returning preview for execution {execution_id}: {file_preview.get('total_rows', 0)} total rows, {file_preview.get('preview_rows', 0)} preview rows"
        )

        return preview_response

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error getting execution preview: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-execution/executions/{execution_id}/logs")
async def get_execution_logs(execution_id: str):
    """Get execution log content for viewing."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        log_path = execution_record.get("log_path", "")
        if not log_path or not log_path.startswith("s3://"):
            raise HTTPException(
                status_code=404, detail="No log file available for this execution"
            )

        # Parse S3 path
        s3_path_parts = log_path.replace("s3://", "").split("/", 1)
        if len(s3_path_parts) != 2:
            raise HTTPException(status_code=400, detail="Invalid log S3 path format")

        bucket_name = s3_path_parts[0]
        object_key = s3_path_parts[1]

        # Get log content from S3
        import boto3
        from botocore.exceptions import ClientError

        s3_client = boto3.client("s3", **config.get_aws_config())

        try:
            response = s3_client.get_object(Bucket=bucket_name, Key=object_key)
            log_content = response["Body"].read().decode("utf-8")

            # Get file metadata
            file_size = response.get("ContentLength", len(log_content.encode("utf-8")))
            last_modified = response.get("LastModified")

            # Parse metrics for additional info
            metrics = {}
            try:
                metrics_str = execution_record.get("metrics", "{}")
                if isinstance(metrics_str, str):
                    metrics = json.loads(metrics_str)
                elif isinstance(metrics_str, dict):
                    metrics = metrics_str
            except (json.JSONDecodeError, TypeError):
                metrics = {}

            logs_response = {
                "execution_id": execution_id,
                "table_name": execution_record.get("table_name", "unknown"),
                "file_name": execution_record.get("file_name", "unknown"),
                "log_path": log_path,
                "log_content": log_content,
                "execution_info": {
                    "status": execution_record.get("status", "unknown"),
                    "created_at": execution_record.get("created_at", ""),
                    "updated_at": execution_record.get("updated_at", ""),
                    "started_at": execution_record.get("started_at", ""),
                    "completed_at": execution_record.get("completed_at", ""),
                    "processing_time_seconds": metrics.get("execution_time_seconds", 0),
                    "rows_processed": metrics.get("rows_processed", 0),
                },
                "log_info": {
                    "file_size_bytes": file_size,
                    "last_modified": last_modified.isoformat()
                    if last_modified
                    else None,
                    "line_count": log_content.count("\n") + 1 if log_content else 0,
                },
            }

            logger.info(
                f"📋 Retrieved log for execution {execution_id}: {file_size} bytes, {logs_response['log_info']['line_count']} lines"
            )

            return logs_response

        except ClientError as e:
            error_code = e.response.get("Error", {}).get("Code", "Unknown")
            if error_code == "NoSuchKey":
                raise HTTPException(status_code=404, detail="Log file not found in S3")
            else:
                logger.error(f"❌ S3 error retrieving log: {str(e)}")
                raise HTTPException(
                    status_code=500, detail="Failed to retrieve log file"
                )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error getting execution logs: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-execution/executions/{execution_id}/logs/download")
async def get_execution_log_download(execution_id: str):
    """Generate a presigned URL for downloading the execution log file."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        log_path = execution_record.get("log_path", "")
        if not log_path or not log_path.startswith("s3://"):
            raise HTTPException(
                status_code=404, detail="No log file available for download"
            )

        # Parse S3 path
        s3_path_parts = log_path.replace("s3://", "").split("/", 1)
        if len(s3_path_parts) != 2:
            raise HTTPException(status_code=400, detail="Invalid log S3 path format")

        bucket_name = s3_path_parts[0]
        object_key = s3_path_parts[1]

        # Generate presigned URL for download (valid for 1 hour)
        import boto3
        from botocore.exceptions import ClientError

        s3_client = boto3.client("s3", **config.get_aws_config())

        try:
            presigned_url = s3_client.generate_presigned_url(
                "get_object",
                Params={"Bucket": bucket_name, "Key": object_key},
                ExpiresIn=3600,  # 1 hour expiration
            )

            # Fix LocalStack URL for browser access (replace internal Docker hostname with localhost)
            # Always do this replacement regardless of config flags, as the URL may contain localstack:4566
            if "localstack:4566" in presigned_url:
                presigned_url = presigned_url.replace(
                    "localstack:4566", "localhost:4566"
                )
                logger.info(
                    f"🔧 Fixed LocalStack URL for log download: {presigned_url[:50]}...localhost:4566..."
                )
            elif "://localstack:" in presigned_url:
                # Also handle cases where port might be different
                presigned_url = presigned_url.replace("://localstack:", "://localhost:")
                logger.info(
                    f"🔧 Fixed LocalStack hostname for log download: {presigned_url[:50]}..."
                )

            # Get file metadata
            try:
                head_response = s3_client.head_object(
                    Bucket=bucket_name, Key=object_key
                )
                file_size = head_response.get("ContentLength", 0)
                last_modified = head_response.get("LastModified")
            except ClientError:
                file_size = 0
                last_modified = None

            download_response = {
                "execution_id": execution_id,
                "download_url": presigned_url,
                "expires_in_seconds": 3600,
                "file_info": {
                    "file_name": f"{execution_record.get('table_name', 'execution')}_log.txt",
                    "file_size_bytes": file_size,
                    "last_modified": last_modified.isoformat()
                    if last_modified
                    else None,
                    "s3_path": log_path,
                },
                "execution_info": {
                    "table_name": execution_record.get("table_name", "unknown"),
                    "status": execution_record.get("status", "unknown"),
                    "completed_at": execution_record.get("updated_at", ""),
                },
            }

            logger.info(
                f"🔗 Generated log download URL for execution {execution_id}: {file_size} bytes"
            )

            return download_response

        except ClientError as e:
            error_code = e.response.get("Error", {}).get("Code", "Unknown")
            if error_code == "NoSuchKey":
                raise HTTPException(status_code=404, detail="Log file not found in S3")
            else:
                logger.error(f"❌ S3 error generating log download URL: {str(e)}")
                raise HTTPException(
                    status_code=500, detail="Failed to generate log download URL"
                )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error generating log download URL: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-execution/executions/{execution_id}/download")
async def get_execution_download(execution_id: str):
    """Generate a presigned URL for downloading the processed file."""

    try:
        execution_record = await database.get_execution_record(execution_id)

        if not execution_record:
            raise HTTPException(status_code=404, detail="Execution not found")

        if execution_record["status"] != "completed":
            raise HTTPException(
                status_code=400, detail="Can only download completed executions"
            )

        output_path = execution_record.get("output_path", "")
        if not output_path or not output_path.startswith("s3://"):
            raise HTTPException(
                status_code=404, detail="No output file available for download"
            )

        # Parse S3 path
        s3_path_parts = output_path.replace("s3://", "").split("/", 1)
        if len(s3_path_parts) != 2:
            raise HTTPException(status_code=400, detail="Invalid S3 path format")

        bucket_name = s3_path_parts[0]
        object_key = s3_path_parts[1]

        # Generate presigned URL for download (valid for 1 hour)
        import boto3
        from botocore.exceptions import ClientError

        s3_client = boto3.client("s3", **config.get_aws_config())

        try:
            presigned_url = s3_client.generate_presigned_url(
                "get_object",
                Params={"Bucket": bucket_name, "Key": object_key},
                ExpiresIn=3600,  # 1 hour expiration
            )

            # Fix LocalStack URL for browser access (replace internal Docker hostname with localhost)
            # Always do this replacement regardless of config flags, as the URL may contain localstack:4566
            if "localstack:4566" in presigned_url:
                presigned_url = presigned_url.replace(
                    "localstack:4566", "localhost:4566"
                )
                logger.info(
                    f"🔧 Fixed LocalStack URL for browser: {presigned_url[:50]}...localhost:4566..."
                )
            elif "://localstack:" in presigned_url:
                # Also handle cases where port might be different
                presigned_url = presigned_url.replace("://localstack:", "://localhost:")
                logger.info(
                    f"🔧 Fixed LocalStack hostname for browser: {presigned_url[:50]}..."
                )

            # Get file metadata
            try:
                head_response = s3_client.head_object(
                    Bucket=bucket_name, Key=object_key
                )
                file_size = head_response.get("ContentLength", 0)
                last_modified = head_response.get("LastModified")
            except ClientError:
                file_size = 0
                last_modified = None

            # Parse metrics for additional info
            metrics = {}
            try:
                metrics_str = execution_record.get("metrics", "{}")
                if isinstance(metrics_str, str):
                    metrics = json.loads(metrics_str)
                elif isinstance(metrics_str, dict):
                    metrics = metrics_str
            except (json.JSONDecodeError, TypeError):
                metrics = {}

            download_response = {
                "execution_id": execution_id,
                "download_url": presigned_url,
                "expires_in_seconds": 3600,
                "file_info": {
                    "file_name": f"{execution_record.get('table_name', 'output')}.csv",
                    "file_size_bytes": file_size,
                    "last_modified": last_modified.isoformat()
                    if last_modified
                    else None,
                    "rows_count": metrics.get("rows_processed", 0),
                    "s3_path": output_path,
                },
                "execution_info": {
                    "table_name": execution_record.get("table_name", "unknown"),
                    "completed_at": execution_record.get("updated_at", ""),
                    "processing_time_seconds": metrics.get("execution_time_seconds", 0),
                },
            }

            logger.info(
                f"🔗 Generated download URL for execution {execution_id}: {file_size} bytes"
            )

            return download_response

        except ClientError as e:
            logger.error(f"❌ S3 error generating presigned URL: {str(e)}")
            raise HTTPException(
                status_code=500, detail="Failed to generate download URL"
            )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error generating download URL: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.put("/code-execution/internal/executions/{execution_id}/status")
async def update_execution_status_internal(execution_id: str, request: Dict[str, Any]):
    """Internal endpoint for executor to update execution status."""

    try:
        status = ExecutionStatus(request["status"])
        progress = request.get("progress")
        current_step = request.get("current_step")
        metrics = request.get("metrics")

        logger.info(
            f"🔄 Internal status update: {execution_id} -> {status.value} ({progress}%)"
        )

        await database.update_execution_status(
            execution_id,
            status=status,
            progress=progress,
            current_step=current_step,
            metrics=metrics,
        )

        # Status updated in database - frontend will get updates via HTTP polling
        logger.info(f"✅ Status updated in database for {execution_id}")

        return {"message": "Status updated successfully"}

    except Exception as e:
        logger.error(f"❌ Error updating execution status internally: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "ETL Code Execution API",
        "version": "1.0.0",
        "environment": env_config.environment.value,
        "executor_url": service_registry.executor_url,
        "ai_assistant_url": service_registry.ai_assistant_url,
        "features": [
            "Pandas code execution",
            "HTTP polling progress tracking",
            "AI failure analysis",
            "Resource optimization",
            "Retry mechanisms",
            "Environment-aware execution",
        ],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "api.main:app",
        host="0.0.0.0",
        port=config.api_port,
        reload=False,
        log_level="info",
    )
