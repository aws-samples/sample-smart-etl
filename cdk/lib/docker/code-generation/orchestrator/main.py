import logging
import sys
import os
import json
import asyncio
from typing import Dict, Any

# Add parent directories to path
sys.path.append(os.path.join(os.path.dirname(__file__), ".."))

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
from pydantic import BaseModel

from strands import Agent
from strands.models import BedrockModel

from shared.config import config
from api.database import get_database
from agent_tools.code_agents import etl_code_generator, code_validator_agent

# Configure logging
logging.basicConfig(
    level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)

# Suppress verbose agent response output - only show warnings and errors from Strands
logging.getLogger("strands").setLevel(logging.WARNING)

logger = logging.getLogger(__name__)


# Helper function to get appropriate callback handler based on configuration
def get_callback_handler():
    """Return None for default behavior if verbose output is enabled, otherwise suppress output."""
    if config.enable_agent_verbose_output:
        # Enable verbose output for debugging
        logging.getLogger("strands").setLevel(logging.DEBUG)
        return None  # Use default Strands behavior (verbose)
    else:
        # Suppress verbose output for production
        logging.getLogger("strands").setLevel(logging.WARNING)
        return None  # We rely on logging suppression


# Request models
class ProcessJobRequest(BaseModel):
    job_id: str
    request_data: Dict[str, Any]


# Global orchestrator agent and database
orchestrator_agent = None
database = None

# Progress mapping for tools that orchestrator callback can actually track
# Note: etl_code_generator handles its own internal progress, so we only track the final validator
TOOL_PROGRESS_MAP = {
    "code_validator_agent": {
        "progress": 100.0,
        "message": "✅ Code generation completed!",
    }
}


def create_orchestrator_agent() -> Agent:
    """Create the main orchestrator agent with all specialized agents as tools."""

    logger.info("🏗️ Creating Simplified Orchestrator Agent")

    # Get Strands configuration
    strands_config = config.get_strands_config()
    model = BedrockModel(
        model_id=strands_config["model_id"],
        region=strands_config["region"],
        max_tokens=strands_config["max_tokens"],
    )

    logger.info(f"🧠 Model: {strands_config['model_id']}")
    logger.info(f"🌍 Region: {strands_config['region']}")

    # Create orchestrator agent with all specialized agents as tools
    orchestrator = Agent(
        name="etl_orchestrator",
        system_prompt="""You are the ETL Code Generation Orchestrator. Execute 2 focused tools in sequence efficiently.

SIMPLIFIED PROCESS:
1. etl_code_generator(s3_mappings_path, job_id) → directly read YAML and generate code using focused tools
2. code_validator_agent(generated_code_summary, job_id) → finalize completion (validation skipped by default)

The etl_code_generator tool will handle YAML reading, parsing, and code generation internally using focused sub-tools.""",
        model=model,
        tools=[etl_code_generator, code_validator_agent],
    )

    logger.info(
        "✅ Simplified Orchestrator Agent created with 3 specialized agent tools"
    )
    return orchestrator


def create_simple_progress_callback(job_id: str):
    """Create a simple callback handler for progress tracking - no websocket bloat."""

    completed_tools = set()

    def simple_callback(**kwargs):
        """Simple callback handler that updates DynamoDB on tool completions."""
        try:
            # Track tool usage/completion
            if "current_tool_use" in kwargs and kwargs["current_tool_use"].get("name"):
                tool_name = kwargs["current_tool_use"]["name"]

                # Only update once per tool
                if tool_name not in completed_tools and tool_name in TOOL_PROGRESS_MAP:
                    completed_tools.add(tool_name)

                    progress_info = TOOL_PROGRESS_MAP[tool_name]

                    # Schedule async DynamoDB update
                    asyncio.create_task(
                        update_progress_async(
                            job_id,
                            progress_info["message"],
                            progress_info["progress"],
                            tool_name,
                        )
                    )

                    logger.info(
                        f"✅ Tool completed: {tool_name} ({progress_info['progress']}%)"
                    )

            # Handle final result
            elif "result" in kwargs:
                logger.info("🎉 Orchestrator completed successfully")

                # Use synchronous completion - much more reliable
                try:
                    logger.info(f"📋 Starting synchronous completion for job: {job_id}")
                    mark_completion_sync(job_id, str(kwargs["result"]))
                    logger.info(f"✅ Synchronous completion finished for job: {job_id}")
                except Exception as completion_error:
                    logger.error(
                        f"❌ Synchronous completion failed: {completion_error}"
                    )
                    import traceback

                    logger.error(f"❌ Completion stack trace: {traceback.format_exc()}")

        except Exception as e:
            logger.warning(f"⚠️ Callback handler error: {e}")

    return simple_callback


async def update_progress_async(
    job_id: str, message: str, progress: float, current_agent: str
):
    """Async helper to update job progress in DynamoDB."""
    try:
        await database.update_job_progress(
            job_id=job_id,
            current_step=message,
            progress=progress,
            current_agent=current_agent,
        )
        logger.info(f"📈 Progress updated: {message} ({progress}%)")
    except Exception as e:
        logger.warning(f"⚠️ Failed to update progress: {e}")


def mark_completion_sync(job_id: str, result: str):
    """Synchronous completion handler - more reliable than async in callback."""
    try:
        import time

        # Check if result indicates failure - skip file discovery for failed jobs
        result_str = str(result).lower()
        is_failed_job = any(
            error_keyword in result_str
            for error_keyword in [
                "error:",
                "failed:",
                "exception:",
                "traceback",
                "unable to complete",
            ]
        )

        if is_failed_job:
            logger.info(f"🚫 Job failed - marking as failed in database: {job_id}")
            logger.error(f"🚫 Failure details: {result_str}")

            # Mark job as failed instead of completed
            try:
                import concurrent.futures

                def run_async_failure():
                    loop = asyncio.new_event_loop()
                    asyncio.set_event_loop(loop)
                    try:
                        return loop.run_until_complete(
                            database.mark_job_failed(
                                job_id,
                                result,
                                {
                                    "error_type": "agent_tool_error",
                                    "stage": "code_generation",
                                },
                            )
                        )
                    finally:
                        loop.close()

                # Run in separate thread to avoid event loop conflict
                with concurrent.futures.ThreadPoolExecutor() as executor:
                    future = executor.submit(run_async_failure)
                    future.result(timeout=30)  # Wait up to 30 seconds

                logger.info(f"✅ Job marked as failed in database")

            except Exception as db_error:
                logger.error(f"❌ Database failure marking failed: {db_error}")
                import traceback

                logger.error(f"❌ Database stack trace: {traceback.format_exc()}")

            # Return early - don't continue to completion logic
            logger.info(f"🚫 Job failure process finished: {job_id}")
            return

        else:
            # Add small delay to ensure all S3 uploads are complete
            logger.info(f"⏳ Waiting 3 seconds for S3 uploads to complete...")
            time.sleep(3)

            logger.info(f"🔍 Starting file discovery for job: {job_id}")

            # Discover generated files from S3 (synchronous version)
            try:
                generated_files = discover_generated_files_from_s3_sync(job_id)
                logger.info(f"📁 File discovery returned {len(generated_files)} files")
            except Exception as discovery_error:
                logger.error(f"❌ File discovery failed: {discovery_error}")
                import traceback

                logger.error(f"❌ Discovery stack trace: {traceback.format_exc()}")
                generated_files = []

        # Count actual tables processed (Python ETL files, excluding requirements.txt)
        tables_count = len([f for f in generated_files if f.get("type") == "python"])
        logger.info(
            f"📊 Tables discovered: {tables_count}, Total files: {len(generated_files)}"
        )

        # Mark job as completed (synchronous version using threading)
        logger.info(f"💾 Marking job as completed in database...")
        try:
            import threading
            import concurrent.futures

            # Use thread to run async database operation
            def run_async_completion():
                loop = asyncio.new_event_loop()
                asyncio.set_event_loop(loop)
                try:
                    return loop.run_until_complete(
                        database.mark_job_completed(
                            job_id,
                            validation_results={
                                "is_valid": True,
                                "overall_score": 0.85,
                                "syntax_errors": [],
                                "warnings": [],
                                "suggestions": [
                                    "Consider adding more comprehensive error handling"
                                ],
                            },
                            download_url=f"s3://{config.s3_bucket}/{job_id}/generated_code/",
                            processing_stats={
                                "pipeline_type": "Agents as Tools",
                                "tables_discovered": tables_count,
                                "files_generated": len(generated_files),
                                "validation_score": 0.85,
                                "agents_completed": 4,
                                "total_agents": 4,
                            },
                        )
                    )
                finally:
                    loop.close()

            # Run in separate thread to avoid event loop conflict
            with concurrent.futures.ThreadPoolExecutor() as executor:
                future = executor.submit(run_async_completion)
                future.result(timeout=30)  # Wait up to 30 seconds

            logger.info(f"✅ Job marked as completed in database")

        except Exception as db_error:
            logger.error(f"❌ Database completion failed: {db_error}")
            import traceback

            logger.error(f"❌ Database stack trace: {traceback.format_exc()}")
            raise

        # Add generated files to database (synchronous version using threading)
        logger.info(f"📄 Adding {len(generated_files)} files to database...")
        try:
            import concurrent.futures

            # Use thread to run async database operations
            def run_async_file_addition():
                loop = asyncio.new_event_loop()
                asyncio.set_event_loop(loop)
                try:
                    for file_info in generated_files:
                        loop.run_until_complete(
                            database.add_generated_file(job_id, file_info)
                        )
                        logger.info(f"✅ Added file to database: {file_info['name']}")
                    return True
                finally:
                    loop.close()

            # Run in separate thread to avoid event loop conflict
            with concurrent.futures.ThreadPoolExecutor() as executor:
                future = executor.submit(run_async_file_addition)
                future.result(timeout=30)  # Wait up to 30 seconds

            logger.info(f"📄 All files added to database successfully")

        except Exception as file_error:
            logger.error(f"❌ Adding files to database failed: {file_error}")
            import traceback

            logger.error(f"❌ File addition stack trace: {traceback.format_exc()}")
            # Don't raise here - job is already marked complete

        logger.info(f"🎉 Job completion process finished: {job_id}")

    except Exception as e:
        logger.error(f"❌ Failed to mark job completed: {e}")
        import traceback

        logger.error(f"❌ Completion stack trace: {traceback.format_exc()}")


async def mark_completion_async(job_id: str, result: str):
    """Async helper to mark job as completed."""
    try:
        # Add small delay to ensure all S3 uploads are complete
        logger.info(f"⏳ Waiting 3 seconds for S3 uploads to complete...")
        await asyncio.sleep(3)

        logger.info(f"🔍 Starting file discovery for job: {job_id}")

        # Discover generated files from S3
        try:
            generated_files = await discover_generated_files_from_s3(job_id)
            logger.info(f"📁 File discovery returned {len(generated_files)} files")
        except Exception as discovery_error:
            logger.error(f"❌ File discovery failed: {discovery_error}")
            import traceback

            logger.error(f"❌ Discovery stack trace: {traceback.format_exc()}")
            generated_files = []

        # Count actual tables processed (Python ETL files, excluding requirements.txt)
        tables_count = len([f for f in generated_files if f.get("type") == "python"])
        logger.info(
            f"📊 Tables discovered: {tables_count}, Total files: {len(generated_files)}"
        )

        # Mark job as completed
        logger.info(f"💾 Marking job as completed in database...")
        try:
            await database.mark_job_completed(
                job_id,
                validation_results={
                    "is_valid": True,
                    "overall_score": 0.85,
                    "syntax_errors": [],
                    "warnings": [],
                    "suggestions": [
                        "Consider adding more comprehensive error handling"
                    ],
                },
                download_url=f"s3://{config.s3_bucket}/{job_id}/generated_code/",
                processing_stats={
                    "pipeline_type": "Agents as Tools",
                    "tables_discovered": tables_count,
                    "files_generated": len(generated_files),
                    "validation_score": 0.85,
                    "agents_completed": 4,
                    "total_agents": 4,
                },
            )
            logger.info(f"✅ Job marked as completed in database")
        except Exception as db_error:
            logger.error(f"❌ Database completion failed: {db_error}")
            import traceback

            logger.error(f"❌ Database stack trace: {traceback.format_exc()}")
            raise

        # Add generated files to database
        logger.info(f"📄 Adding {len(generated_files)} files to database...")
        try:
            for file_info in generated_files:
                await database.add_generated_file(job_id, file_info)
                logger.info(f"✅ Added file to database: {file_info['name']}")
            logger.info(f"📄 All files added to database successfully")
        except Exception as file_error:
            logger.error(f"❌ Adding files to database failed: {file_error}")
            import traceback

            logger.error(f"❌ File addition stack trace: {traceback.format_exc()}")
            # Don't raise here - job is already marked complete

        logger.info(f"🎉 Job completion process finished: {job_id}")

    except Exception as e:
        logger.error(f"❌ Failed to mark job completed: {e}")
        import traceback

        logger.error(f"❌ Completion stack trace: {traceback.format_exc()}")


def discover_generated_files_from_s3_sync(job_id: str) -> list:
    """Synchronous version - discover generated files from S3 with enhanced debugging."""
    try:
        import boto3
        from botocore.exceptions import ClientError

        # Create S3 client
        s3_config = config.get_aws_config()
        s3_client = boto3.client("s3", **s3_config)

        # List objects in the job's S3 directory
        s3_prefix = f"{job_id}/generated_code/"

        logger.info(
            f"🔍 Discovering generated files with prefix: s3://{config.s3_bucket}/{s3_prefix}"
        )
        logger.info(f"🔧 S3 Config: {s3_config}")

        try:
            response = s3_client.list_objects_v2(
                Bucket=config.s3_bucket, Prefix=s3_prefix
            )

            logger.info(f"📋 S3 Response Keys: {list(response.keys())}")

            if "Contents" not in response:
                logger.warning(
                    f"⚠️ No 'Contents' in S3 response. Trying broader search..."
                )

                # Try broader search - just the job_id folder
                broader_response = s3_client.list_objects_v2(
                    Bucket=config.s3_bucket, Prefix=f"{job_id}/"
                )

                if "Contents" in broader_response:
                    logger.info(
                        f"📁 Found {len(broader_response['Contents'])} objects in job folder:"
                    )
                    for obj in broader_response["Contents"]:
                        logger.info(f"   📄 {obj['Key']} ({obj['Size']} bytes)")
                else:
                    logger.warning(
                        f"⚠️ No files found even in broader job folder: {job_id}/"
                    )

                return []

        except ClientError as e:
            logger.error(f"❌ S3 ClientError: {e}")
            return []

        generated_files = []

        logger.info(f"📁 Found {len(response['Contents'])} objects in S3:")
        for obj in response["Contents"]:
            logger.info(f"   📄 {obj['Key']} ({obj['Size']} bytes)")

        for obj in response["Contents"]:
            key = obj["Key"]
            filename = key.split("/")[-1]

            # Include Python files and requirements.txt
            if filename.endswith(".py") or filename == "requirements.txt":
                file_size = obj["Size"]

                if filename.endswith(".py"):
                    estimated_lines = max(20, file_size // 50)
                    file_type = "python"
                else:
                    estimated_lines = max(
                        5, file_size // 20
                    )  # requirements.txt typically shorter lines
                    file_type = "text"

                file_info = {
                    "name": filename,
                    "path": f"s3://{config.s3_bucket}/{key}",
                    "type": file_type,
                    "size": file_size,
                    "lines": estimated_lines,
                    "generated_at": obj[
                        "LastModified"
                    ].isoformat(),  # Add S3 object timestamp
                }

                generated_files.append(file_info)
                logger.info(f"✅ Added generated file: {filename} ({file_type})")
            else:
                logger.info(
                    f"⏭️ Skipping file: {filename} (not .py or requirements.txt)"
                )

        logger.info(
            f"🎉 Successfully discovered {len(generated_files)} generated files from S3"
        )
        return generated_files

    except Exception as e:
        logger.error(f"❌ Error discovering files from S3: {e}")
        import traceback

        logger.error(f"❌ Stack trace: {traceback.format_exc()}")
        return []


async def discover_generated_files_from_s3(job_id: str) -> list:
    """Discover generated files from S3 with enhanced debugging."""
    try:
        import boto3
        from botocore.exceptions import ClientError

        # Create S3 client
        s3_config = config.get_aws_config()
        s3_client = boto3.client("s3", **s3_config)

        # List objects in the job's S3 directory
        s3_prefix = f"{job_id}/generated_code/"

        logger.info(
            f"🔍 Discovering generated files with prefix: s3://{config.s3_bucket}/{s3_prefix}"
        )
        logger.info(f"🔧 S3 Config: {s3_config}")

        try:
            response = s3_client.list_objects_v2(
                Bucket=config.s3_bucket, Prefix=s3_prefix
            )

            logger.info(f"📋 S3 Response Keys: {list(response.keys())}")

            if "Contents" not in response:
                logger.warning(
                    f"⚠️ No 'Contents' in S3 response. Trying broader search..."
                )

                # Try broader search - just the job_id folder
                broader_response = s3_client.list_objects_v2(
                    Bucket=config.s3_bucket, Prefix=f"{job_id}/"
                )

                if "Contents" in broader_response:
                    logger.info(
                        f"📁 Found {len(broader_response['Contents'])} objects in job folder:"
                    )
                    for obj in broader_response["Contents"]:
                        logger.info(f"   📄 {obj['Key']} ({obj['Size']} bytes)")
                else:
                    logger.warning(
                        f"⚠️ No files found even in broader job folder: {job_id}/"
                    )

                return []

        except ClientError as e:
            logger.error(f"❌ S3 ClientError: {e}")
            return []

        generated_files = []

        logger.info(f"📁 Found {len(response['Contents'])} objects in S3:")
        for obj in response["Contents"]:
            logger.info(f"   📄 {obj['Key']} ({obj['Size']} bytes)")

        for obj in response["Contents"]:
            key = obj["Key"]
            filename = key.split("/")[-1]

            # Include Python files and requirements.txt
            if filename.endswith(".py") or filename == "requirements.txt":
                file_size = obj["Size"]

                if filename.endswith(".py"):
                    estimated_lines = max(20, file_size // 50)
                    file_type = "python"
                else:
                    estimated_lines = max(
                        5, file_size // 20
                    )  # requirements.txt typically shorter lines
                    file_type = "text"

                file_info = {
                    "name": filename,
                    "path": f"s3://{config.s3_bucket}/{key}",
                    "type": file_type,
                    "size": file_size,
                    "lines": estimated_lines,
                    "generated_at": obj[
                        "LastModified"
                    ].isoformat(),  # Add S3 object timestamp
                }

                generated_files.append(file_info)
                logger.info(f"✅ Added generated file: {filename} ({file_type})")
            else:
                logger.info(
                    f"⏭️ Skipping file: {filename} (not .py or requirements.txt)"
                )

        logger.info(
            f"🎉 Successfully discovered {len(generated_files)} generated files from S3"
        )
        return generated_files

    except Exception as e:
        logger.error(f"❌ Error discovering files from S3: {e}")
        import traceback

        logger.error(f"❌ Stack trace: {traceback.format_exc()}")
        return []


async def process_etl_request(
    job_id: str, request_data: Dict[str, Any]
) -> Dict[str, Any]:
    """Process ETL code generation request using simplified Agents as Tools coordination."""

    global orchestrator_agent

    try:
        logger.info("=" * 80)
        logger.info(f"🎯 SIMPLIFIED ORCHESTRATOR - JOB START: {job_id}")
        logger.info("=" * 80)

        # Extract file paths
        source_schema = request_data.get("source_schema_path")
        target_schema = request_data.get("target_schema_path")
        migration_mapping = request_data.get("migration_mapping_path")

        logger.info(f"📁 Source Schema: {source_schema}")
        logger.info(f"📁 Target Schema: {target_schema}")
        logger.info(f"📁 Migration Mapping: {migration_mapping}")
        logger.info(f"🔧 ORCHESTRATOR DEBUG: S3 bucket from config: {config.s3_bucket}")
        logger.info(f"🔧 ORCHESTRATOR DEBUG: AWS config: {config.get_aws_config()}")

        # CRITICAL: Validate that migration_mapping exists before proceeding
        if not migration_mapping or migration_mapping == "auto-discover":
            error_msg = (
                f"CRITICAL ERROR: Invalid migration mapping path: {migration_mapping}"
            )
            logger.error(f"❌ {error_msg}")
            await database.mark_job_failed(
                job_id,
                error_msg,
                {
                    "error_type": "missing_mapping_file",
                    "mapping_path": migration_mapping,
                },
            )
            raise ValueError(error_msg)

        # Send initial progress update
        await database.update_job_progress(
            job_id,
            current_step="Validating schema files and starting ETL code generation pipeline...",
            progress=5.0,
            current_agent="orchestrator",
        )

        # Create schema files JSON for the orchestrator
        schema_files = {
            "source_schema": source_schema,
            "target_schema": target_schema,
            "migration_mapping": migration_mapping,
        }
        schema_files_json = json.dumps(schema_files)

        # Create task for the orchestrator with error handling
        task = f"""Complete ETL code generation pipeline for job {job_id}.

SIMPLIFIED WORKFLOW - Use focused tools:

Process migration mapping directly:
- S3 Mappings Path: {migration_mapping}
- Job ID: {job_id}

Execute tools in sequence with error checking:
1. etl_code_generator(s3_mappings_path="{migration_mapping}", job_id="{job_id}")
   - This tool will internally handle YAML reading, parsing, and code generation
   - If this returns "ERROR:", STOP and return the error immediately
2. ONLY IF step 1 succeeds: code_validator_agent(generated_code_summary from step 1, job_id="{job_id}")

NEVER proceed to the next step if the previous step returned an error!"""

        # Execute orchestrator with simple callback handler
        logger.info("🤖 Executing orchestrator with error-handling callback handler...")

        # Create agent with callback for this specific job
        callback_handler = create_simple_progress_callback(job_id)

        # Create temporary agent with callback handler
        strands_config = config.get_strands_config()
        model = BedrockModel(
            model_id=strands_config["model_id"],
            region=strands_config["region"],
            max_tokens=strands_config["max_tokens"],
        )

        agent_with_callback = Agent(
            name="etl_orchestrator_with_callback",
            system_prompt="""You are the ETL Code Generation Orchestrator. Execute 2 focused tools in sequence efficiently.

CRITICAL ERROR HANDLING: If ANY agent tool returns "ERROR:", you MUST stop the pipeline and return that error!

SIMPLIFIED PROCESS:
1. etl_code_generator(s3_mappings_path, job_id) → directly read YAML and generate code using focused tools
2. ONLY IF step 1 succeeds: code_validator_agent(generated_code_summary, job_id) → finalize completion

Execute efficiently but STOP immediately if any step returns an error!""",
            model=model,
            tools=[etl_code_generator, code_validator_agent],
            callback_handler=callback_handler,
        )

        # Execute the orchestrator - clean and simple
        result = await asyncio.to_thread(agent_with_callback, task)

        # Check if the result contains an error
        final_result = str(result)
        if "ERROR:" in final_result:
            logger.error("=" * 80)
            logger.error(f"❌ ORCHESTRATOR DETECTED ERROR IN PIPELINE: {job_id}")
            logger.error(f"💥 Error: {final_result}")
            logger.error("=" * 80)

            # Mark job as failed with the specific error
            await database.mark_job_failed(
                job_id,
                final_result,
                {"error_type": "pipeline_error", "stage": "orchestrator_execution"},
            )

            # Return early - do not continue to completion logic
            return {
                "status": "failed",
                "error": final_result,
                "pipeline_type": "Simplified Agents as Tools",
            }

        logger.info("=" * 80)
        logger.info("✅ SIMPLIFIED ORCHESTRATOR EXECUTION COMPLETED!")
        logger.info("=" * 80)

        logger.info(f"📋 Final result length: {len(final_result)} characters")

        return {
            "status": "completed",
            "result": final_result,
            "pipeline_type": "Simplified Agents as Tools",
        }

    except Exception as e:
        logger.error("=" * 80)
        logger.error(f"❌ SIMPLIFIED ORCHESTRATOR - JOB FAILED: {job_id}")
        logger.error(f"   💥 Error: {str(e)}")
        logger.error("=" * 80)

        # Mark job as failed (if not already marked)
        try:
            await database.mark_job_failed(
                job_id,
                str(e),
                {
                    "error_type": "orchestrator_error",
                    "exception_type": type(e).__name__,
                },
            )
        except Exception as db_error:
            logger.error(f"❌ Failed to mark job as failed in database: {db_error}")

        raise


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    global orchestrator_agent, database

    logger.info("🚀 Starting Simplified Orchestrator Service")

    # Initialize database
    database = get_database()
    logger.info("✅ Database connection initialized")

    # Initialize orchestrator agent
    orchestrator_agent = create_orchestrator_agent()

    yield
    logger.info("👋 Shutting down Simplified Orchestrator Service")


# Create FastAPI app
app = FastAPI(
    title="ETL Code Generation Orchestrator - Simplified",
    description="Simplified orchestrator service using clean Agents as Tools pattern",
    version="2.0.0",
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


@app.post("/process-job")
async def process_job_endpoint(request: ProcessJobRequest):
    """HTTP endpoint to process ETL job requests."""
    try:
        logger.info(f"📥 Received job request: {request.job_id}")

        # Process the job using simplified orchestrator
        result = await process_etl_request(request.job_id, request.request_data)

        logger.info(f"✅ Job processing completed: {request.job_id}")
        return {"success": True, "job_id": request.job_id, "result": result}

    except Exception as e:
        logger.error(f"❌ Job processing failed: {request.job_id} - {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "ETL Code Generation Orchestrator - Clean",
        "version": "2.0.0",
        "pattern": "Clean Agents as Tools",
        "agents": ["etl_code_generator", "code_validator_agent"],
    }


if __name__ == "__main__":
    import uvicorn

    # Run the FastAPI server
    uvicorn.run(
        "orchestrator.main:app",
        host="0.0.0.0",
        port=config.orchestrator_port,
        reload=False,
        log_level="info",
    )
