import asyncio
import tempfile
import boto3
import os
import time
from typing import Dict, Any
from abc import ABC, abstractmethod

from shared.environment import EnvironmentConfig, LoggingStrategy


class ExecutionStrategy(ABC):
    """Abstract base class for execution strategies."""

    def __init__(
        self, env_config: EnvironmentConfig, config, s3_client, logger: LoggingStrategy
    ):
        self.env = env_config
        self.config = config
        self.s3_client = s3_client
        self.logger = logger

    @abstractmethod
    async def execute(self, request: Dict[str, Any]) -> Dict[str, Any]:
        """Execute the pandas code based on the strategy."""
        pass

    def get_file_size(self, file_path: str) -> int:
        """Get file size in bytes."""
        try:
            if file_path.startswith("s3://"):
                # Parse S3 path
                parts = file_path.replace("s3://", "").split("/", 1)
                bucket = parts[0]
                key = parts[1] if len(parts) > 1 else ""

                response = self.s3_client.head_object(Bucket=bucket, Key=key)
                return response["ContentLength"]
            else:
                return os.path.getsize(file_path) if os.path.exists(file_path) else 0
        except Exception:
            return 0

    async def get_file_preview(self, file_path: str, max_rows: int = 10) -> dict:
        """Generate a preview of the output file for better UX."""
        try:
            import pandas as pd
            from io import StringIO

            if file_path.startswith("s3://"):
                # Parse S3 path and read from S3
                parts = file_path.replace("s3://", "").split("/", 1)
                bucket = parts[0]
                key = parts[1] if len(parts) > 1 else ""

                response = self.s3_client.get_object(Bucket=bucket, Key=key)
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
            self.logger.log_error(
                f"Failed to generate file preview: {str(preview_error)}"
            )
            return {
                "error": str(preview_error),
                "total_rows": 0,
                "total_columns": 0,
                "columns": [],
                "data": [],
                "preview_rows": 0,
            }


class LocalExecutionStrategy(ExecutionStrategy):
    """Direct execution strategy for local development."""

    async def execute(self, request: Dict[str, Any]) -> Dict[str, Any]:
        """Execute pandas code directly in the current container."""

        execution_id = request["execution_id"]
        migration_id = request["migration_id"]
        file_name = request["file_name"]
        table_name = request["table_name"]
        input_path = request["input_path"]
        output_path = request["output_path"]
        log_path = request.get("log_path")
        resource_config = request.get("resource_config", {})

        self.logger.log_execution_start(execution_id, table_name, migration_id)

        start_time = time.time()
        temp_files = []

        try:
            # Download generated Python file from S3
            code_key = f"{migration_id}/generated_code/{file_name}"

            with tempfile.NamedTemporaryFile(
                mode="w", suffix=".py", delete=False, dir=self.config.temp_dir
            ) as f:
                try:
                    response = self.s3_client.get_object(
                        Bucket=self.config.code_gen_bucket, Key=code_key
                    )
                    code_content = response["Body"].read().decode("utf-8")
                    f.write(code_content)
                    temp_py_file = f.name
                    temp_files.append(temp_py_file)

                except Exception as e:
                    error_msg = f"Failed to download code file: {str(e)}"
                    self.logger.log_error(error_msg, execution_id)
                    return {"status": "failed", "error": error_msg}

            # Check for and install requirements.txt if it exists
            requirements_key = f"{migration_id}/generated_code/requirements.txt"
            requirements_file = None

            try:
                # Try to download requirements.txt
                response = self.s3_client.get_object(
                    Bucket=self.config.code_gen_bucket, Key=requirements_key
                )
                requirements_content = response["Body"].read().decode("utf-8")

                # Save to temp file
                requirements_file = tempfile.NamedTemporaryFile(
                    mode="w", suffix=".txt", delete=False, dir=self.config.temp_dir
                )
                requirements_file.write(requirements_content)
                requirements_file.close()
                temp_files.append(requirements_file.name)

                self.logger.debug(
                    "Installing Python dependencies from requirements.txt", execution_id
                )

                # Install requirements
                install_process = await asyncio.create_subprocess_exec(
                    "pip",
                    "install",
                    "-r",
                    requirements_file.name,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    cwd=self.config.temp_dir,
                )

                install_stdout, install_stderr = await asyncio.wait_for(
                    install_process.communicate(),
                    timeout=300,  # 5 minute timeout for pip install
                )

                if install_process.returncode == 0:
                    self.logger.debug(
                        "Successfully installed dependencies from requirements.txt",
                        execution_id,
                    )
                else:
                    self.logger.log_warning(
                        f"pip install had non-zero exit code but continuing: {install_stderr.decode('utf-8')}",
                        execution_id,
                    )

            except Exception as e:
                # requirements.txt not found or install failed - continue anyway
                self.logger.debug(
                    f"No requirements.txt found or install failed (continuing): {str(e)}",
                    execution_id,
                )

            # Check if input file exists
            input_file_size = self.get_file_size(input_path)
            if input_file_size == 0:
                error_msg = f"Input file not found or empty: {input_path}"
                self.logger.log_error(error_msg, execution_id)
                return {"status": "failed", "error": error_msg}

            # Set up environment for execution
            execution_env = os.environ.copy()

            # Set AWS credentials and configuration
            if self.config.aws_access_key_id:
                execution_env["AWS_ACCESS_KEY_ID"] = self.config.aws_access_key_id
            if self.config.aws_secret_access_key:
                execution_env["AWS_SECRET_ACCESS_KEY"] = (
                    self.config.aws_secret_access_key
                )
            if self.config.aws_session_token:
                execution_env["AWS_SESSION_TOKEN"] = self.config.aws_session_token

            # Always set region explicitly
            if self.config.aws_region:
                execution_env["AWS_DEFAULT_REGION"] = self.config.aws_region
                execution_env["AWS_REGION"] = self.config.aws_region

            # LocalStack configuration (for local dev)
            if self.env.use_localstack and self.env.localstack_endpoint:
                execution_env["AWS_ENDPOINT_URL"] = self.env.localstack_endpoint
                execution_env["AWS_S3_ENDPOINT_URL"] = self.env.localstack_endpoint
                execution_env["AWS_DYNAMODB_ENDPOINT_URL"] = (
                    self.env.localstack_endpoint
                )

            # Execute the Python file
            subprocess_args = ["python", temp_py_file, input_path, output_path]
            timeout_seconds = resource_config.get(
                "timeout_seconds", self.config.max_execution_time
            )

            try:
                process = await asyncio.create_subprocess_exec(
                    *subprocess_args,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.PIPE,
                    env=execution_env,
                    cwd=self.config.temp_dir,
                )

                stdout, stderr = await asyncio.wait_for(
                    process.communicate(), timeout=timeout_seconds
                )

                execution_time = int(time.time() - start_time)

                if process.returncode == 0:
                    # Execution successful
                    output_file_size = self.get_file_size(output_path)
                    rows_processed = 0  # Default fallback

                    # Try to get actual row count from stdout
                    stdout_text = stdout.decode("utf-8") if stdout else ""

                    # Extract row count from stdout
                    import re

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
                            break

                    # If still 0, estimate from file size
                    if rows_processed == 0 and output_file_size > 0:
                        estimated_rows = max(1, output_file_size // 100)
                        rows_processed = estimated_rows

                    # Generate file preview for better UX
                    file_preview = await self.get_file_preview(output_path, max_rows=10)

                    self.logger.log_execution_complete(
                        execution_id, table_name, rows_processed, execution_time
                    )

                    # Upload execution log if available
                    if log_path:
                        try:
                            log_content = f"Execution completed successfully\n"
                            log_content += f"Execution time: {execution_time}s\n"
                            log_content += f"Rows processed: {rows_processed:,}\n"
                            log_content += f"Input size: {input_file_size:,} bytes\n"
                            log_content += f"Output size: {output_file_size:,} bytes\n"
                            log_content += "\n--- STDOUT ---\n"
                            log_content += stdout.decode("utf-8")
                            if stderr:
                                log_content += "\n--- STDERR ---\n"
                                log_content += stderr.decode("utf-8")

                            # Upload log to S3
                            log_key = log_path.replace(
                                f"s3://{self.config.s3_bucket}/", ""
                            )
                            self.s3_client.put_object(
                                Bucket=self.config.s3_bucket,
                                Key=log_key,
                                Body=log_content.encode("utf-8"),
                            )

                        except Exception as e:
                            self.logger.log_warning(
                                f"Failed to upload log: {str(e)}", execution_id
                            )

                    return {
                        "status": "completed",
                        "execution_time": execution_time,
                        "rows_processed": rows_processed,
                        "input_file_size": input_file_size,
                        "output_file_size": output_file_size,
                        "file_preview": file_preview,
                    }

                else:
                    # Execution failed
                    error_output = (
                        stderr.decode("utf-8") if stderr else "No error output"
                    )
                    stdout_output = (
                        stdout.decode("utf-8") if stdout else "No stdout output"
                    )

                    error_msg = (
                        f"Pandas execution failed with return code {process.returncode}"
                    )
                    self.logger.log_execution_failed(
                        execution_id, table_name, error_output
                    )

                    # Upload failure log
                    if log_path:
                        try:
                            log_content = f"Execution failed with return code {process.returncode}\n"
                            log_content += f"Execution time: {execution_time}s\n"
                            log_content += f"\n--- STDOUT ---\n"
                            log_content += stdout_output
                            log_content += f"\n--- STDERR ---\n"
                            log_content += error_output

                            log_key = log_path.replace(
                                f"s3://{self.config.s3_bucket}/", ""
                            )
                            self.s3_client.put_object(
                                Bucket=self.config.s3_bucket,
                                Key=log_key,
                                Body=log_content.encode("utf-8"),
                            )

                        except Exception as e:
                            self.logger.log_warning(
                                f"Failed to upload failure log: {str(e)}", execution_id
                            )

                    return {
                        "status": "failed",
                        "error": error_msg,
                        "details": error_output,
                    }

            except asyncio.TimeoutError:
                # Execution timed out
                process.terminate()
                try:
                    await asyncio.wait_for(process.wait(), timeout=10.0)
                except asyncio.TimeoutError:
                    process.kill()
                    await process.wait()

                error_msg = f"Execution timed out after {timeout_seconds} seconds"
                self.logger.log_execution_failed(execution_id, table_name, error_msg)

                return {"status": "failed", "error": error_msg}

        except Exception as e:
            error_msg = f"Executor error: {str(e)}"
            self.logger.log_error(error_msg, execution_id, e)
            return {"status": "failed", "error": error_msg}

        finally:
            # Cleanup temp files
            for temp_file in temp_files:
                try:
                    if os.path.exists(temp_file):
                        os.unlink(temp_file)
                except Exception as e:
                    self.logger.log_warning(
                        f"Failed to cleanup temp file {temp_file}: {e}"
                    )


class FargateExecutionStrategy(ExecutionStrategy):
    """Fargate execution strategy for production deployments."""

    async def execute(self, request: Dict[str, Any]) -> Dict[str, Any]:
        """Spawn isolated Fargate task for production execution."""

        execution_id = request["execution_id"]
        migration_id = request["migration_id"]
        file_name = request["file_name"]
        table_name = request["table_name"]
        input_path = request["input_path"]
        output_path = request["output_path"]
        log_path = request.get("log_path")
        resource_config = request.get("resource_config", {})

        self.logger.log_execution_start(execution_id, table_name, migration_id)

        try:
            # Initialize ECS client
            ecs_client = boto3.client("ecs", **self.env.get_aws_config())

            # Calculate resources
            memory_mb = resource_config.get(
                "memory_mb", self.config.default_memory_limit_mb
            )
            cpu_units = (
                resource_config.get("cpu_cores", 1) * 1024
            )  # Convert cores to CPU units
            timeout_seconds = resource_config.get(
                "timeout_seconds", self.config.max_execution_time
            )

            self.logger.debug(
                f"Task resources: {memory_mb}MB memory, {cpu_units} CPU units, {timeout_seconds}s timeout",
                execution_id,
            )

            # Get cluster and task definition from config
            cluster_arn = getattr(
                self.config, "execution_cluster_arn", "code-execution-cluster"
            )
            task_definition = getattr(
                self.config, "execution_task_definition", "code-execution-task:1"
            )

            # Launch Fargate task
            response = await ecs_client.run_task(
                cluster=cluster_arn,
                taskDefinition=task_definition,
                launchType="FARGATE",
                networkConfiguration={
                    "awsvpcConfiguration": {
                        "subnets": getattr(self.config, "private_subnet_ids", []),
                        "securityGroups": [
                            getattr(self.config, "execution_security_group", "")
                        ],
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
                                {
                                    "name": "AWS_DEFAULT_REGION",
                                    "value": self.config.aws_region,
                                },
                                {"name": "S3_BUCKET", "value": self.config.s3_bucket},
                                {
                                    "name": "CODE_GEN_BUCKET",
                                    "value": self.config.code_gen_bucket,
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

            self.logger.debug(f"Launched Fargate task {task_id}", execution_id)

            return {
                "status": "task_launched",
                "task_arn": task_arn,
                "task_id": task_id,
                "execution_id": execution_id,
            }

        except Exception as e:
            error_msg = f"Failed to launch Fargate task: {str(e)}"
            self.logger.log_error(error_msg, execution_id, e)
            return {"status": "failed", "error": error_msg}


class ExecutionStrategyFactory:
    """Factory for creating execution strategies based on environment."""

    @staticmethod
    def create_strategy(
        env_config: EnvironmentConfig, config, s3_client, logger: LoggingStrategy
    ) -> ExecutionStrategy:
        """Create appropriate execution strategy based on environment."""
        # Always use direct execution in the executor container
        # Never spawn new ECS tasks - the executor service handles execution directly
        return LocalExecutionStrategy(env_config, config, s3_client, logger)
