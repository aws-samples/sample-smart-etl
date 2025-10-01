import asyncio
import boto3
import logging
import os
import time
import psutil
import httpx
import json
import tempfile
from datetime import datetime
from typing import Dict, Any
from fastapi import FastAPI
from contextlib import asynccontextmanager

from shared.config import config
from shared.environment import env_config, service_registry, LoggingStrategy
from shared.execution_strategy import ExecutionStrategyFactory
from shared.models import ExecutionStatus

# Initialize logging strategy
log_strategy = LoggingStrategy(env_config, "executor")

# Configure logging level based on environment
logging.basicConfig(
    level=getattr(logging, env_config.get_log_level()),
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)

# Suppress verbose HTTP logging in production
if env_config.is_production:
    logging.getLogger("httpx").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    log_strategy.log_service_ready(config.executor_port)

    # Ensure temp directory exists
    os.makedirs(config.temp_dir, exist_ok=True)
    log_strategy.debug(f"Temp directory ready: {config.temp_dir}")

    yield
    log_strategy.logger.info("Shutting down Pandas Executor Service")


# Create FastAPI app
app = FastAPI(
    title="Pandas Executor",
    description="Service for executing generated pandas ETL code",
    version="1.0.0",
    lifespan=lifespan,
)

# Initialize AWS clients and execution strategy
s3_client = boto3.client("s3", **config.get_s3_config())
execution_strategy = ExecutionStrategyFactory.create_strategy(
    env_config, config, s3_client, log_strategy
)


async def update_execution_status(
    execution_id: str,
    status: ExecutionStatus,
    progress: float = None,
    current_step: str = None,
    metrics: Dict[str, Any] = None,
):
    """Update execution status in DynamoDB using clean implementation."""

    try:
        # Get DynamoDB client
        dynamodb = boto3.client("dynamodb", **config.get_aws_config())
        table_name = config.execution_table

        log_strategy.log_status_update(execution_id, status.value, progress)

        # Prepare update expression
        update_expression = "SET #status = :status, updated_at = :updated_at"
        expression_values = {
            ":status": {"S": status.value},
            ":updated_at": {"S": datetime.utcnow().isoformat()},
        }
        expression_names = {"#status": "status"}

        if progress is not None:
            update_expression += ", progress = :progress"
            expression_values[":progress"] = {"N": str(progress)}

        if current_step:
            update_expression += ", current_step = :current_step"
            expression_values[":current_step"] = {"S": current_step}

        if metrics:
            update_expression += ", #metrics = :metrics"
            expression_values[":metrics"] = {"S": json.dumps(metrics)}
            expression_names["#metrics"] = "metrics"

        # Add started_at for RUNNING status
        if status == ExecutionStatus.RUNNING:
            update_expression += ", started_at = :started_at"
            expression_values[":started_at"] = {"S": datetime.utcnow().isoformat()}

        # Add completed_at for final statuses
        if status in [ExecutionStatus.COMPLETED, ExecutionStatus.FAILED]:
            update_expression += ", completed_at = :completed_at"
            expression_values[":completed_at"] = {"S": datetime.utcnow().isoformat()}

        # Update DynamoDB
        response = dynamodb.update_item(
            TableName=table_name,
            Key={"execution_id": {"S": execution_id}},
            UpdateExpression=update_expression,
            ExpressionAttributeValues=expression_values,
            ExpressionAttributeNames=expression_names,
            ReturnValues="ALL_NEW",
        )

        log_strategy.debug(f"Successfully updated DynamoDB status for {execution_id}")

    except Exception as e:
        log_strategy.log_error(
            f"Failed to update execution status in DynamoDB: {str(e)}", execution_id
        )
        # Continue execution - status updates are not critical enough to fail the whole execution


async def trigger_failure_analysis(
    execution_id: str,
    error_message: str,
    error_logs: str = None,
    execution_context: Dict[str, Any] = None,
):
    """Send failure to AI assistant for analysis."""

    try:
        payload = {
            "execution_id": execution_id,
            "error_message": error_message,
            "error_logs": error_logs,
            "execution_context": execution_context or {},
        }

        async with httpx.AsyncClient() as client:
            response = await client.post(
                f"{service_registry.ai_assistant_url}/analyze-failure",
                json=payload,
                timeout=30.0,
            )

            if response.status_code == 200:
                log_strategy.debug(
                    f"Triggered AI failure analysis for execution {execution_id}"
                )
            else:
                log_strategy.log_warning(
                    f"Failed to trigger failure analysis: {response.status_code}",
                    execution_id,
                )

    except Exception as e:
        log_strategy.log_error(
            f"Failed to trigger failure analysis: {str(e)}", execution_id
        )


@app.post("/execute")
async def execute_pandas_code(request: Dict):
    """Execute pandas code using streamlined execution strategy."""

    execution_id = request["execution_id"]
    table_name = request["table_name"]

    log_strategy.log_execution_start(
        execution_id, table_name, request.get("migration_id")
    )

    try:
        # Update status to running
        await update_execution_status(
            execution_id,
            ExecutionStatus.RUNNING,
            progress=5.0,
            current_step="Initializing execution",
        )

        # Use execution strategy pattern to handle local vs production
        result = await execution_strategy.execute(request)

        if result.get("status") == "completed":
            log_strategy.log_execution_complete(
                execution_id,
                table_name,
                result.get("rows_processed", 0),
                result.get("execution_time", 0),
            )

            # Update final status with metrics
            await update_execution_status(
                execution_id,
                ExecutionStatus.COMPLETED,
                progress=100.0,
                current_step="Execution completed successfully",
                metrics={
                    "rows_processed": result.get("rows_processed", 0),
                    "input_file_size": result.get("input_file_size", 0),
                    "output_file_size": result.get("output_file_size", 0),
                    "execution_time_seconds": result.get("execution_time", 0),
                    "file_preview": result.get("file_preview", {}),
                    "completed_at": datetime.utcnow().isoformat(),
                    "processing_rate_rows_per_second": round(
                        result.get("rows_processed", 0)
                        / max(result.get("execution_time", 1), 1),
                        2,
                    ),
                },
            )

        elif result.get("status") == "failed":
            log_strategy.log_execution_failed(
                execution_id, table_name, result.get("error", "Unknown error")
            )

            await update_execution_status(
                execution_id,
                ExecutionStatus.FAILED,
                progress=0.0,
                current_step=result.get("error", "Execution failed"),
            )

            # Trigger AI failure analysis
            await trigger_failure_analysis(
                execution_id,
                result.get("error", "Unknown error"),
                error_logs=result.get("details", ""),
                execution_context={
                    "phase": "execution",
                    "table_name": table_name,
                    "migration_id": request.get("migration_id"),
                    "file_name": request.get("file_name"),
                },
            )

        return result

    except Exception as e:
        error_msg = f"Executor error: {str(e)}"
        log_strategy.log_error(error_msg, execution_id, e)

        await update_execution_status(
            execution_id, ExecutionStatus.FAILED, progress=0.0, current_step=error_msg
        )

        await trigger_failure_analysis(
            execution_id,
            error_msg,
            execution_context={
                "phase": "executor_error",
                "exception_type": type(e).__name__,
                "table_name": table_name,
            },
        )

        return {"status": "failed", "error": error_msg}


def get_file_size(file_path: str) -> int:
    """Get file size in bytes."""
    try:
        if file_path.startswith("s3://"):
            # Parse S3 path
            parts = file_path.replace("s3://", "").split("/", 1)
            bucket = parts[0]
            key = parts[1] if len(parts) > 1 else ""

            response = s3_client.head_object(Bucket=bucket, Key=key)
            return response["ContentLength"]
        else:
            return os.path.getsize(file_path) if os.path.exists(file_path) else 0
    except Exception:
        return 0


async def get_file_preview(file_path: str, max_rows: int = 10) -> dict:
    """Generate a preview of the output file for better UX."""
    try:
        import pandas as pd
        from io import StringIO

        if file_path.startswith("s3://"):
            # Parse S3 path and read from S3
            parts = file_path.replace("s3://", "").split("/", 1)
            bucket = parts[0]
            key = parts[1] if len(parts) > 1 else ""

            response = s3_client.get_object(Bucket=bucket, Key=key)
            content = response["Body"].read().decode("utf-8")

            # Read CSV content into pandas
            df = pd.read_csv(StringIO(content))
        else:
            # Read local file
            df = pd.read_csv(file_path)

        # Get basic file info
        total_rows, total_cols = df.shape
        column_names = df.columns.tolist()

        # Get preview data (first few rows)
        preview_df = df.head(max_rows)

        # Convert to records for JSON serialization
        preview_data = []
        for _, row in preview_df.iterrows():
            row_dict = {}
            for col in column_names:
                value = row[col]
                # Handle NaN and convert to string for JSON safety
                if pd.isna(value):
                    row_dict[col] = None
                else:
                    row_dict[col] = str(value)
            preview_data.append(row_dict)

        # Generate column info with data types
        column_info = []
        for col in column_names:
            col_info = {
                "name": col,
                "type": str(df[col].dtype),
                "non_null_count": int(df[col].count()),
                "sample_values": df[col].dropna().head(3).astype(str).tolist(),
            }
            column_info.append(col_info)

        return {
            "total_rows": total_rows,
            "total_columns": total_cols,
            "columns": column_info,
            "data": preview_data,
            "preview_rows": len(preview_data),
        }

    except Exception as preview_error:
        log_strategy.log_error(f"Failed to generate file preview: {str(preview_error)}")
        return {
            "error": str(preview_error),
            "total_rows": 0,
            "total_columns": 0,
            "columns": [],
            "data": [],
            "preview_rows": 0,
        }


# Legacy function - to be removed after API migration
async def execute_direct_local(request: Dict):
    """Direct execution for local development (same as current behavior)."""

    execution_id = request["execution_id"]
    migration_id = request["migration_id"]
    file_name = request["file_name"]
    table_name = request["table_name"]
    input_path = request["input_path"]
    output_path = request["output_path"]
    log_path = request.get("log_path")
    resource_config = request.get("resource_config", {})

    logger.info(f"🚀 Starting ETL execution: {file_name}")

    start_time = time.time()
    temp_files = []

    try:
        # Update status to running
        await update_execution_status(
            execution_id,
            ExecutionStatus.RUNNING,
            progress=10.0,
            current_step="Downloading generated code from S3",
        )

        # Download generated Python file from S3
        code_key = f"{migration_id}/generated_code/{file_name}"

        with tempfile.NamedTemporaryFile(
            mode="w", suffix=".py", delete=False, dir=config.temp_dir
        ) as f:
            try:
                response = s3_client.get_object(
                    Bucket=config.code_gen_bucket, Key=code_key
                )
                code_content = response["Body"].read().decode("utf-8")
                f.write(code_content)
                temp_py_file = f.name
                temp_files.append(temp_py_file)

            except Exception as e:
                error_msg = f"Failed to download code file: {str(e)}"
                logger.error(f"❌ {error_msg}")
                await update_execution_status(
                    execution_id,
                    ExecutionStatus.FAILED,
                    progress=0.0,
                    current_step=error_msg,
                )
                await trigger_failure_analysis(
                    execution_id,
                    error_msg,
                    execution_context={
                        "phase": "download",
                        "file_name": file_name,
                        "code_key": code_key,
                    },
                )
                return {"status": "failed", "error": error_msg}

        # Check for and install requirements.txt if it exists
        await update_execution_status(
            execution_id,
            ExecutionStatus.RUNNING,
            progress=15.0,
            current_step="Checking for dependencies (requirements.txt)",
        )

        requirements_key = f"{migration_id}/generated_code/requirements.txt"
        requirements_file = None

        try:
            # Try to download requirements.txt
            response = s3_client.get_object(
                Bucket=config.code_gen_bucket, Key=requirements_key
            )
            requirements_content = response["Body"].read().decode("utf-8")

            # Save to temp file
            requirements_file = tempfile.NamedTemporaryFile(
                mode="w", suffix=".txt", delete=False, dir=config.temp_dir
            )
            requirements_file.write(requirements_content)
            requirements_file.close()
            temp_files.append(requirements_file.name)

            logger.info(f"📦 Found requirements.txt, installing dependencies...")
            await update_execution_status(
                execution_id,
                ExecutionStatus.RUNNING,
                progress=17.0,
                current_step="Installing Python dependencies from requirements.txt",
            )

            # Install requirements
            install_process = await asyncio.create_subprocess_exec(
                "pip",
                "install",
                "-r",
                requirements_file.name,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                cwd=config.temp_dir,
            )

            install_stdout, install_stderr = await asyncio.wait_for(
                install_process.communicate(),
                timeout=300,  # 5 minute timeout for pip install
            )

            if install_process.returncode == 0:
                logger.info(
                    f"✅ Successfully installed dependencies from requirements.txt"
                )
            else:
                logger.warning(
                    f"⚠️ pip install had non-zero exit code but continuing: {install_stderr.decode('utf-8')}"
                )

        except Exception as e:
            # requirements.txt not found or install failed - continue anyway
            logger.info(
                f"📋 No requirements.txt found or install failed (continuing): {str(e)}"
            )

        # Check if input file exists
        await update_execution_status(
            execution_id,
            ExecutionStatus.RUNNING,
            progress=20.0,
            current_step="Checking input data availability",
        )

        input_file_size = get_file_size(input_path)
        if input_file_size == 0:
            error_msg = f"Input file not found or empty: {input_path}"
            logger.error(f"❌ {error_msg}")
            await update_execution_status(
                execution_id,
                ExecutionStatus.FAILED,
                progress=0.0,
                current_step=error_msg,
            )
            await trigger_failure_analysis(
                execution_id,
                error_msg,
                execution_context={
                    "phase": "input_validation",
                    "input_path": input_path,
                    "input_file_size": input_file_size,
                },
            )
            return {"status": "failed", "error": error_msg}

        # Skip row estimation to avoid bucket access issues
        estimated_rows = 0
        logger.info(f"📊 Processing input file: {input_path}")

        await update_execution_status(
            execution_id,
            ExecutionStatus.RUNNING,
            progress=30.0,
            current_step=f"Starting pandas execution ({estimated_rows:,} rows estimated)",
        )

        # Create log file for execution
        log_file = None
        if log_path:
            log_file = tempfile.NamedTemporaryFile(
                mode="w", suffix=".log", delete=False, dir=config.temp_dir
            )
            temp_files.append(log_file.name)
            log_file.close()

        # Set up environment for execution
        execution_env = os.environ.copy()

        # CRITICAL FIX: Only set AWS credentials if they have actual values
        # This preserves ECS task role credentials when explicit ones aren't available
        logger.info(f"🔧 AWS CREDENTIALS DEBUG: Checking config values...")
        logger.info(
            f"🔧 AWS CREDENTIALS DEBUG: aws_access_key_id = {config.aws_access_key_id is not None}"
        )
        logger.info(
            f"🔧 AWS CREDENTIALS DEBUG: aws_secret_access_key = {config.aws_secret_access_key is not None}"
        )
        logger.info(f"🔧 AWS CREDENTIALS DEBUG: aws_region = {config.aws_region}")

        # Only set explicit credentials if they exist (for local dev)
        if config.aws_access_key_id:
            execution_env["AWS_ACCESS_KEY_ID"] = config.aws_access_key_id
            logger.info(f"✅ AWS CREDENTIALS DEBUG: Set explicit AWS_ACCESS_KEY_ID")
        else:
            logger.info(
                f"🔧 AWS CREDENTIALS DEBUG: Using inherited AWS_ACCESS_KEY_ID (ECS task role)"
            )

        if config.aws_secret_access_key:
            execution_env["AWS_SECRET_ACCESS_KEY"] = config.aws_secret_access_key
            logger.info(f"✅ AWS CREDENTIALS DEBUG: Set explicit AWS_SECRET_ACCESS_KEY")
        else:
            logger.info(
                f"🔧 AWS CREDENTIALS DEBUG: Using inherited AWS_SECRET_ACCESS_KEY (ECS task role)"
            )

        # Always set region explicitly
        if config.aws_region:
            execution_env["AWS_DEFAULT_REGION"] = config.aws_region
            execution_env["AWS_REGION"] = config.aws_region
            logger.info(f"✅ AWS CREDENTIALS DEBUG: Set region to {config.aws_region}")

        # LocalStack configuration (for local dev)
        if config.use_localstack and config.localstack_endpoint:
            execution_env["AWS_ENDPOINT_URL"] = config.localstack_endpoint
            execution_env["AWS_S3_ENDPOINT_URL"] = config.localstack_endpoint
            execution_env["AWS_DYNAMODB_ENDPOINT_URL"] = config.localstack_endpoint
            logger.info(f"🔧 AWS CREDENTIALS DEBUG: Set LocalStack endpoints")

        # Session token (if available)
        if config.aws_session_token:
            execution_env["AWS_SESSION_TOKEN"] = config.aws_session_token
            logger.info(f"✅ AWS CREDENTIALS DEBUG: Set session token")

        logger.info(
            f"🔧 Executing pandas code with timeout {resource_config.get('timeout_seconds', config.max_execution_time)}s"
        )

        # CRITICAL: Validate all parameters before subprocess call to identify None values
        logger.info(f"🔧 SUBPROCESS DEBUG: Validating parameters...")
        logger.info(f"🔧 SUBPROCESS DEBUG: temp_py_file = {temp_py_file}")
        logger.info(f"🔧 SUBPROCESS DEBUG: input_path = {input_path}")
        logger.info(f"🔧 SUBPROCESS DEBUG: output_path = {output_path}")
        logger.info(f"🔧 SUBPROCESS DEBUG: config.temp_dir = {config.temp_dir}")

        # Check for None values that would cause the subprocess error
        if temp_py_file is None:
            error_msg = (
                "CRITICAL: temp_py_file is None - Python file not downloaded properly"
            )
            logger.error(f"❌ {error_msg}")
            raise ValueError(error_msg)

        if input_path is None:
            error_msg = "CRITICAL: input_path is None - missing input file path"
            logger.error(f"❌ {error_msg}")
            raise ValueError(error_msg)

        if output_path is None:
            error_msg = "CRITICAL: output_path is None - missing output file path"
            logger.error(f"❌ {error_msg}")
            raise ValueError(error_msg)

        if config.temp_dir is None:
            error_msg = "CRITICAL: config.temp_dir is None - missing temp directory"
            logger.error(f"❌ {error_msg}")
            raise ValueError(error_msg)

        # Validate that temp_py_file exists
        if not os.path.exists(temp_py_file):
            error_msg = (
                f"CRITICAL: Downloaded Python file does not exist: {temp_py_file}"
            )
            logger.error(f"❌ {error_msg}")
            raise FileNotFoundError(error_msg)

        logger.info(f"✅ SUBPROCESS VALIDATION: All parameters are valid")

        # CRITICAL: Debug environment variables for None values
        logger.info(f"🔧 ENV DEBUG: Checking execution_env for None values...")
        none_env_vars = []
        for key, value in execution_env.items():
            if value is None:
                none_env_vars.append(key)
                logger.error(f"❌ ENV DEBUG: {key} = None")
            elif key in [
                "AWS_ACCESS_KEY_ID",
                "AWS_SECRET_ACCESS_KEY",
                "AWS_DEFAULT_REGION",
            ]:
                logger.info(
                    f"🔧 ENV DEBUG: {key} = {value[:10] if value else 'None'}..."
                )

        if none_env_vars:
            error_msg = (
                f"CRITICAL: Environment variables contain None values: {none_env_vars}"
            )
            logger.error(f"❌ {error_msg}")
            raise ValueError(error_msg)

        logger.info(f"✅ ENV DEBUG: No None values in environment")

        # CRITICAL: Debug log file creation
        log_file_path = None
        if log_file:
            log_file_path = log_file.name
            logger.info(f"🔧 LOG DEBUG: log_file.name = {log_file_path}")
            if log_file_path is None:
                error_msg = "CRITICAL: log_file.name returned None"
                logger.error(f"❌ {error_msg}")
                raise ValueError(error_msg)
        else:
            logger.info(f"🔧 LOG DEBUG: log_file is None (this may be OK)")

        # Simple execution: all ETL scripts take input_path and output_path only
        subprocess_args = ["python", temp_py_file, input_path, output_path]
        logger.info(f" Executing with standard arguments: input_path, output_path")

        logger.info(f"🔧 SUBPROCESS DEBUG: Final parameters before call:")
        logger.info(f"🔧 SUBPROCESS DEBUG: args = {subprocess_args}")
        logger.info(f"🔧 SUBPROCESS DEBUG: cwd = {config.temp_dir}")
        logger.info(f"🔧 SUBPROCESS DEBUG: env keys = {list(execution_env.keys())}")

        # Validate each subprocess argument individually
        for i, arg in enumerate(subprocess_args):
            if arg is None:
                error_msg = f"CRITICAL: subprocess_args[{i}] is None: {subprocess_args}"
                logger.error(f"❌ {error_msg}")
                raise ValueError(error_msg)

        # Execute the Python file with dynamically determined arguments
        try:
            logger.info(
                f"🔧 SUBPROCESS DEBUG: About to call asyncio.create_subprocess_exec..."
            )
            process = await asyncio.create_subprocess_exec(
                *subprocess_args,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                env=execution_env,
                cwd=config.temp_dir,
            )
            logger.info(f"✅ SUBPROCESS DEBUG: Successfully created subprocess")
        except Exception as subprocess_error:
            error_msg = f"CRITICAL SUBPROCESS ERROR: {str(subprocess_error)}"
            logger.error(f"❌ {error_msg}")
            logger.error(f"❌ Error type: {type(subprocess_error).__name__}")
            logger.error(f"❌ Subprocess args were: {subprocess_args}")
            logger.error(f"❌ CWD was: {config.temp_dir}")
            raise subprocess_error

        # Monitor execution with timeout
        timeout_seconds = resource_config.get(
            "timeout_seconds", config.max_execution_time
        )

        try:
            stdout, stderr = await asyncio.wait_for(
                process.communicate(), timeout=timeout_seconds
            )

            execution_time = int(time.time() - start_time)

            if process.returncode == 0:
                # Execution successful
                logger.info(
                    f"✅ Pandas execution completed successfully in {execution_time}s"
                )

                # Get output file size and try to estimate rows
                output_file_size = get_file_size(output_path)
                rows_processed = 0  # Default fallback

                # Try to get actual row count from stdout (pandas scripts often print this)
                stdout_text = stdout.decode("utf-8") if stdout else ""

                # Multiple strategies to extract row count
                import re

                # Strategy 1: Look for explicit row count messages
                patterns = [
                    r"(\d+)\s*rows?\s*processed",
                    r"processed\s*(\d+)\s*rows?",
                    r"shape:\s*\((\d+),",
                    r"(\d+)\s*records?\s*processed",
                    r"wrote\s*(\d+)\s*rows?",
                    r"saved\s*(\d+)\s*rows?",
                ]

                for pattern in patterns:
                    match = re.search(pattern, stdout_text, re.IGNORECASE)
                    if match:
                        rows_processed = int(match.group(1))
                        logger.info(
                            f"🔍 Extracted row count from stdout using pattern '{pattern}': {rows_processed}"
                        )
                        break

                # Strategy 2: If still 0, estimate from file size (rough estimate)
                if rows_processed == 0 and output_file_size > 0:
                    # Rough estimate: assume average row size of 100 bytes (very rough)
                    estimated_rows = max(1, output_file_size // 100)
                    rows_processed = estimated_rows
                    logger.info(
                        f"🔍 Estimated row count from file size: {rows_processed} (very rough estimate)"
                    )

                # Generate file preview for better UX
                file_preview = None
                try:
                    file_preview = await get_file_preview(output_path, max_rows=10)
                    logger.info(
                        f"📊 Generated file preview with {len(file_preview.get('data', []))} sample rows"
                    )
                except Exception as preview_error:
                    logger.warning(
                        f"⚠️ Failed to generate file preview: {str(preview_error)}"
                    )
                    file_preview = {"error": "Failed to generate preview", "data": []}

                # Clean business summary
                logger.info(f"✅ Execution completed successfully")
                logger.info(
                    f"📈 Results: {rows_processed:,} rows processed in {execution_time}s"
                )
                logger.info(f"📁 Output saved to: {output_path}")

                # Upload execution log if available
                if log_file and log_path:
                    try:
                        with open(log_file.name, "w") as lf:
                            lf.write(f"Execution completed successfully\n")
                            lf.write(f"Execution time: {execution_time}s\n")
                            lf.write(f"Rows processed: {rows_processed:,}\n")
                            lf.write(f"Input size: {input_file_size:,} bytes\n")
                            lf.write(f"Output size: {output_file_size:,} bytes\n")
                            lf.write("\n--- STDOUT ---\n")
                            lf.write(stdout.decode("utf-8"))
                            if stderr:
                                lf.write("\n--- STDERR ---\n")
                                lf.write(stderr.decode("utf-8"))

                        # Upload log to S3
                        log_key = log_path.replace(f"s3://{config.s3_bucket}/", "")
                        s3_client.upload_file(log_file.name, config.s3_bucket, log_key)
                        logger.info(f"📋 Execution log uploaded to {log_path}")

                    except Exception as e:
                        logger.warning(f"⚠️ Failed to upload log: {str(e)}")

                # Update final status - THIS IS THE CRITICAL FIX
                logger.info(
                    f"🔧 CRITICAL: About to update final status to COMPLETED for {execution_id}"
                )

                try:
                    # Prepare comprehensive metrics including file preview
                    final_metrics = {
                        "rows_processed": rows_processed,
                        "input_file_size": input_file_size,
                        "output_file_size": output_file_size,
                        "execution_time_seconds": execution_time,
                        "file_preview": file_preview,
                        "completed_at": datetime.utcnow().isoformat(),
                        "processing_rate_rows_per_second": round(
                            rows_processed / max(execution_time, 1), 2
                        ),
                    }

                    await update_execution_status(
                        execution_id,
                        ExecutionStatus.COMPLETED,
                        progress=100.0,
                        current_step="Execution completed successfully",
                        metrics=final_metrics,
                    )
                    logger.info(
                        f"✅ CRITICAL: Successfully updated final status to COMPLETED for {execution_id}"
                    )

                except Exception as status_error:
                    logger.error(
                        f"❌ CRITICAL: Failed to update final status to COMPLETED: {str(status_error)}"
                    )
                    logger.error(
                        f"❌ CRITICAL: This is why executions get stuck at 'running'!"
                    )

                    # Try a simpler status update as fallback
                    try:
                        logger.info(f"🔧 CRITICAL: Trying fallback status update...")
                        await update_execution_status(
                            execution_id, ExecutionStatus.COMPLETED, progress=100.0
                        )
                        logger.info(f"✅ CRITICAL: Fallback status update succeeded!")
                    except Exception as fallback_error:
                        logger.error(
                            f"❌ CRITICAL: Even fallback status update failed: {str(fallback_error)}"
                        )

                return {
                    "status": "completed",
                    "execution_time": execution_time,
                    "rows_processed": rows_processed,
                    "input_file_size": input_file_size,
                    "output_file_size": output_file_size,
                }

            else:
                # Execution failed
                error_output = stderr.decode("utf-8") if stderr else "No error output"
                stdout_output = stdout.decode("utf-8") if stdout else "No stdout output"

                error_msg = (
                    f"Pandas execution failed with return code {process.returncode}"
                )
                logger.error(f"❌ {error_msg}")
                logger.error(f"❌ STDERR: {error_output}")
                logger.error(f"📄 STDOUT: {stdout_output}")

                # Upload failure log
                if log_file and log_path:
                    try:
                        with open(log_file.name, "w") as lf:
                            lf.write(
                                f"Execution failed with return code {process.returncode}\n"
                            )
                            lf.write(
                                f"Execution time: {int(time.time() - start_time)}s\n"
                            )
                            lf.write(f"\n--- STDOUT ---\n")
                            lf.write(stdout_output)
                            lf.write(f"\n--- STDERR ---\n")
                            lf.write(error_output)

                        log_key = log_path.replace(f"s3://{config.s3_bucket}/", "")
                        s3_client.upload_file(log_file.name, config.s3_bucket, log_key)

                    except Exception as e:
                        logger.warning(f"⚠️ Failed to upload failure log: {str(e)}")

                await update_execution_status(
                    execution_id,
                    ExecutionStatus.FAILED,
                    progress=0.0,
                    current_step=error_msg,
                )

                # Trigger AI failure analysis
                await trigger_failure_analysis(
                    execution_id,
                    error_output,
                    error_logs=f"STDOUT:\n{stdout_output}\n\nSTDERR:\n{error_output}",
                    execution_context={
                        "phase": "execution",
                        "return_code": process.returncode,
                        "execution_time": int(time.time() - start_time),
                        "estimated_rows": estimated_rows,
                        "input_file_size": input_file_size,
                        "resource_config": resource_config,
                    },
                )

                return {"status": "failed", "error": error_msg, "details": error_output}

        except asyncio.TimeoutError:
            # Execution timed out
            process.terminate()
            try:
                await asyncio.wait_for(process.wait(), timeout=10.0)
            except asyncio.TimeoutError:
                process.kill()
                await process.wait()

            error_msg = f"Execution timed out after {timeout_seconds} seconds"
            logger.error(f"⏱️ {error_msg}")

            await update_execution_status(
                execution_id,
                ExecutionStatus.FAILED,
                progress=0.0,
                current_step=error_msg,
            )

            await trigger_failure_analysis(
                execution_id,
                error_msg,
                execution_context={
                    "phase": "timeout",
                    "timeout_seconds": timeout_seconds,
                    "estimated_rows": estimated_rows,
                    "input_file_size": input_file_size,
                    "resource_config": resource_config,
                },
            )

            return {"status": "failed", "error": error_msg}

    except Exception as e:
        error_msg = f"Executor error: {str(e)}"
        logger.error(f"❌ {error_msg}")

        await update_execution_status(
            execution_id, ExecutionStatus.FAILED, progress=0.0, current_step=error_msg
        )

        await trigger_failure_analysis(
            execution_id,
            error_msg,
            execution_context={
                "phase": "executor_error",
                "exception_type": type(e).__name__,
            },
        )

        return {"status": "failed", "error": error_msg}

    finally:
        # Cleanup temp files
        for temp_file in temp_files:
            try:
                if os.path.exists(temp_file):
                    os.unlink(temp_file)
                    logger.debug(f"🧹 Cleaned up temp file: {temp_file}")
            except Exception as e:
                logger.warning(f"⚠️ Failed to cleanup temp file {temp_file}: {e}")


async def execute_fargate_task(request: Dict):
    """Spawn isolated Fargate task for production execution."""

    execution_id = request["execution_id"]
    migration_id = request["migration_id"]
    file_name = request["file_name"]
    table_name = request["table_name"]
    input_path = request["input_path"]
    output_path = request["output_path"]
    log_path = request.get("log_path")
    resource_config = request.get("resource_config", {})

    logger.info(f"☁️ Spawning Fargate task for execution {execution_id}")

    try:
        # Initialize ECS client
        ecs_client = boto3.client("ecs", **config.get_aws_config())

        # Calculate resources
        memory_mb = resource_config.get("memory_mb", config.default_memory_limit_mb)
        cpu_units = (
            resource_config.get("cpu_cores", 1) * 1024
        )  # Convert cores to CPU units
        timeout_seconds = resource_config.get(
            "timeout_seconds", config.max_execution_time
        )

        logger.info(
            f"📊 Task resources: {memory_mb}MB memory, {cpu_units} CPU units, {timeout_seconds}s timeout"
        )

        # Get cluster and task definition from config
        cluster_arn = getattr(config, "execution_cluster_arn", "code-execution-cluster")
        task_definition = getattr(
            config, "execution_task_definition", "code-execution-task:1"
        )

        # Launch Fargate task
        response = await ecs_client.run_task(
            cluster=cluster_arn,
            taskDefinition=task_definition,
            launchType="FARGATE",
            networkConfiguration={
                "awsvpcConfiguration": {
                    "subnets": getattr(config, "private_subnet_ids", []),
                    "securityGroups": [getattr(config, "execution_security_group", "")],
                    "assignPublicIp": "DISABLED",
                }
            },
            overrides={
                "cpu": str(cpu_units),
                "memory": str(memory_mb),
                "containerOverrides": [
                    {
                        "name": "code-executor",
                        "environment": [
                            {"name": "EXECUTION_ID", "value": execution_id},
                            {"name": "MIGRATION_ID", "value": migration_id},
                            {"name": "FILE_NAME", "value": file_name},
                            {"name": "TABLE_NAME", "value": table_name},
                            {"name": "INPUT_PATH", "value": input_path},
                            {"name": "OUTPUT_PATH", "value": output_path},
                            {"name": "LOG_PATH", "value": log_path or ""},
                            {
                                "name": "EXECUTION_TIMEOUT",
                                "value": str(timeout_seconds),
                            },
                            {"name": "API_CALLBACK_URL", "value": EXECUTION_API_URL},
                            {"name": "AWS_DEFAULT_REGION", "value": config.aws_region},
                            {"name": "S3_BUCKET", "value": config.s3_bucket},
                            {
                                "name": "CODE_GEN_BUCKET",
                                "value": config.code_gen_bucket,
                            },
                        ],
                    }
                ],
            },
            tags=[
                {"key": "ExecutionId", "value": execution_id},
                {"key": "MigrationId", "value": migration_id},
                {"key": "TableName", "value": table_name},
                {"key": "Service", "value": "CodeExecution"},
                {"key": "Environment", "value": "production"},
            ],
        )

        # Extract task ARN
        task_arn = response["tasks"][0]["taskArn"]
        task_id = task_arn.split("/")[-1]  # Extract short task ID

        logger.info(f"🚀 Launched Fargate task {task_id} for execution {execution_id}")
        logger.info(f"📋 Task ARN: {task_arn}")

        # Update execution status to indicate task launched
        await update_execution_status(
            execution_id,
            ExecutionStatus.RUNNING,
            progress=5.0,
            current_step=f"Fargate task {task_id} launched successfully",
        )

        # Start monitoring the task in background
        asyncio.create_task(monitor_fargate_task(execution_id, task_arn))

        return {
            "status": "task_launched",
            "task_arn": task_arn,
            "task_id": task_id,
            "execution_id": execution_id,
        }

    except Exception as e:
        error_msg = f"Failed to launch Fargate task: {str(e)}"
        logger.error(f"❌ {error_msg}")

        # Update execution status to failed
        await update_execution_status(
            execution_id, ExecutionStatus.FAILED, progress=0.0, current_step=error_msg
        )

        # Trigger failure analysis
        await trigger_failure_analysis(
            execution_id,
            error_msg,
            execution_context={
                "phase": "task_launch",
                "resource_config": resource_config,
                "migration_id": migration_id,
                "file_name": file_name,
            },
        )

        return {"status": "failed", "error": error_msg}


async def monitor_fargate_task(execution_id: str, task_arn: str):
    """Monitor Fargate task execution and handle completion."""

    task_id = task_arn.split("/")[-1]
    logger.info(f"👀 Starting monitoring for Fargate task {task_id}")

    try:
        ecs_client = boto3.client("ecs", **config.get_aws_config())
        cluster_arn = getattr(config, "execution_cluster_arn", "code-execution-cluster")

        # Monitor task until completion
        max_attempts = 1800  # 30 minutes max (1 attempt per second)
        attempt = 0

        while attempt < max_attempts:
            try:
                # Describe task to get current status
                response = await ecs_client.describe_tasks(
                    cluster=cluster_arn, tasks=[task_arn]
                )

                if not response["tasks"]:
                    logger.warning(
                        f"⚠️ Task {task_id} not found, may have been terminated"
                    )
                    break

                task = response["tasks"][0]
                last_status = task.get("lastStatus", "UNKNOWN")
                desired_status = task.get("desiredStatus", "UNKNOWN")

                logger.debug(
                    f"🔍 Task {task_id} status: {last_status} (desired: {desired_status})"
                )

                # Check if task completed
                if last_status in ["STOPPED"]:
                    exit_code = None
                    stop_reason = task.get("stoppedReason", "Unknown")

                    # Get container exit code
                    containers = task.get("containers", [])
                    for container in containers:
                        if container.get("name") == "code-executor":
                            exit_code = container.get("exitCode")
                            break

                    logger.info(
                        f"🏁 Task {task_id} completed with exit code: {exit_code}"
                    )
                    logger.info(f"📋 Stop reason: {stop_reason}")

                    # Note: The actual task will report its own status via API callback
                    # This monitoring is mainly for infrastructure failures
                    if exit_code != 0:
                        logger.warning(
                            f"⚠️ Task {task_id} failed with non-zero exit code"
                        )
                        # Don't update status here - let the task report its own failure

                    break

                # Sleep before next check
                await asyncio.sleep(1)
                attempt += 1

            except Exception as e:
                logger.warning(f"⚠️ Error monitoring task {task_id}: {str(e)}")
                await asyncio.sleep(5)  # Wait longer on error
                attempt += 5

        if attempt >= max_attempts:
            logger.error(
                f"⏱️ Task {task_id} monitoring timed out after {max_attempts} seconds"
            )
            await update_execution_status(
                execution_id,
                ExecutionStatus.FAILED,
                progress=0.0,
                current_step="Task monitoring timed out - task may still be running",
            )

    except Exception as e:
        logger.error(f"❌ Failed to monitor task {task_id}: {str(e)}")
        # Don't fail the execution for monitoring errors - the task may still succeed


@app.get("/health")
async def health_check():
    """Health check endpoint."""

    # Check system resources
    memory = psutil.virtual_memory()
    cpu_percent = psutil.cpu_percent(interval=1)
    disk = psutil.disk_usage(config.temp_dir)

    return {
        "status": "healthy",
        "service": "Pandas Executor",
        "version": "1.0.0",
        "resources": {
            "memory_usage_percent": memory.percent,
            "memory_available_mb": memory.available // 1024 // 1024,
            "cpu_usage_percent": cpu_percent,
            "disk_free_mb": disk.free // 1024 // 1024,
            "temp_dir": config.temp_dir,
        },
        "config": {
            "max_execution_time": config.max_execution_time,
            "default_memory_limit_mb": config.default_memory_limit_mb,
            "s3_bucket": config.s3_bucket,
            "code_gen_bucket": config.code_gen_bucket,
        },
    }


@app.get("/stats")
async def get_system_stats():
    """Get detailed system statistics."""

    memory = psutil.virtual_memory()
    cpu_times = psutil.cpu_times()
    disk = psutil.disk_usage(config.temp_dir)

    return {
        "memory": {
            "total_mb": memory.total // 1024 // 1024,
            "available_mb": memory.available // 1024 // 1024,
            "used_mb": memory.used // 1024 // 1024,
            "percent": memory.percent,
        },
        "cpu": {
            "count": psutil.cpu_count(),
            "percent": psutil.cpu_percent(interval=1),
            "times": {
                "user": cpu_times.user,
                "system": cpu_times.system,
                "idle": cpu_times.idle,
            },
        },
        "disk": {
            "total_mb": disk.total // 1024 // 1024,
            "free_mb": disk.free // 1024 // 1024,
            "used_mb": disk.used // 1024 // 1024,
            "percent": (disk.used / disk.total) * 100,
        },
        "temp_dir": config.temp_dir,
        "active_processes": len(psutil.pids()),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "executor.main:app",
        host="0.0.0.0",
        port=config.executor_port,
        reload=False,
        log_level="info",
    )
