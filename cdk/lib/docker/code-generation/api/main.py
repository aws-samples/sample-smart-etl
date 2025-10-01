from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from contextlib import asynccontextmanager
import uuid
import logging
import asyncio
import httpx
import os
from datetime import datetime
from typing import Dict, Any, List
import json
import decimal

from api.models import (
    CodeGenerationRequest,
    CodeGenerationResponse,
    JobStatusResponse,
    GeneratedFile,
    ValidationResult,
)
from api.database import get_database
from shared.config import config

# Configure logging
logging.basicConfig(
    level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)

logger = logging.getLogger(__name__)

# Orchestrator service URL - use environment variable if set, fallback to service discovery
ORCHESTRATOR_URL = os.getenv(
    "ORCHESTRATOR_ENDPOINT",
    f"http://orchestrator.codegen.local:{config.orchestrator_port}",
)


def convert_decimals(obj):
    """Convert DynamoDB Decimal objects to standard Python numeric types for JSON serialization."""
    if isinstance(obj, decimal.Decimal):
        # Convert Decimal to float, or int if it's a whole number
        if obj % 1 == 0:
            return int(obj)
        return float(obj)
    elif isinstance(obj, dict):
        return {key: convert_decimals(value) for key, value in obj.items()}
    elif isinstance(obj, list):
        return [convert_decimals(item) for item in obj]
    return obj


class WebSocketManager:
    """Manage WebSocket connections with DynamoDB polling for real-time updates."""

    def __init__(self):
        self.active_connections: Dict[str, List[WebSocket]] = {}
        self.last_job_states: Dict[
            str, Dict[str, Any]
        ] = {}  # Track last known state for change detection

    async def connect(self, websocket: WebSocket, job_id: str):
        """Connect a WebSocket for job updates."""
        await websocket.accept()
        if job_id not in self.active_connections:
            self.active_connections[job_id] = []
        self.active_connections[job_id].append(websocket)
        logger.info(
            f"🔗 WebSocket connected for job {job_id} - {len(self.active_connections[job_id])} total connections"
        )

    def disconnect(self, websocket: WebSocket, job_id: str):
        """Disconnect a WebSocket."""
        if job_id in self.active_connections:
            if websocket in self.active_connections[job_id]:
                self.active_connections[job_id].remove(websocket)
                logger.info(
                    f"🔌 WebSocket disconnected for job {job_id} - {len(self.active_connections[job_id])} remaining"
                )

            # Clean up empty job connections
            if not self.active_connections[job_id]:
                del self.active_connections[job_id]
                # Also clean up last known state
                if job_id in self.last_job_states:
                    del self.last_job_states[job_id]

    async def check_and_broadcast_job_changes(self, job_id: str) -> bool:
        """Check DynamoDB for job changes and broadcast if anything changed."""
        try:
            # Get current job state from DynamoDB
            job_record = await database.get_job_record(job_id)
            if not job_record:
                return False

            # Create current state summary for comparison
            current_state = {
                "status": job_record.get("status"),
                "progress": float(job_record.get("overall_progress", 0.0)),
                "current_step": job_record.get("current_step", "Processing..."),
                "current_agent": job_record.get("current_agent"),
                "codes_generated": len(job_record.get("generated_files", [])),
                "tables_discovered": job_record.get("processing_stats", {}).get(
                    "tables_discovered", 0
                ),
                "updated_at": job_record.get("updated_at"),
            }

            # Get last known state
            last_state = self.last_job_states.get(job_id, {})

            # Check if anything significant changed
            changed = False
            changes = []

            for key, value in current_state.items():
                if last_state.get(key) != value:
                    changes.append(f"{key}: {last_state.get(key)} -> {value}")
                    changed = True

            if changed:
                logger.info(f"📊 Job {job_id} state changed: {', '.join(changes)}")

                # Update last known state
                self.last_job_states[job_id] = current_state.copy()

                # Broadcast to all connected clients
                await self.broadcast_to_job_clients(
                    job_id,
                    {
                        "job_id": job_id,
                        "status": current_state["status"],
                        "progress": current_state["progress"],
                        "message": current_state["current_step"],
                        "current_agent": current_state["current_agent"],
                        "codes_generated": current_state["codes_generated"],
                        "tables_discovered": current_state["tables_discovered"],
                        "generated_files": job_record.get("generated_files", []),
                        "processing_stats": job_record.get("processing_stats", {}),
                        "type": "progress_update",
                    },
                )

                return True
            else:
                logger.debug(f"📊 Job {job_id} - no changes detected")
                return False

        except Exception as e:
            logger.error(f"❌ Error checking job changes for {job_id}: {e}")
            return False

    async def broadcast_to_job_clients(self, job_id: str, update_data: Dict[str, Any]):
        """Broadcast update to all connected clients for a job."""
        if job_id not in self.active_connections:
            logger.debug(f"📤 No active connections for job {job_id}")
            return

        logger.info(
            f"📤 Broadcasting to {len(self.active_connections[job_id])} clients for job {job_id}"
        )

        try:
            # Convert any Decimal objects to standard Python numeric types
            serializable_data = convert_decimals(update_data)
            message = json.dumps(serializable_data)

            # Send to all connected clients for this job
            disconnected = []
            sent_count = 0
            for websocket in self.active_connections[job_id]:
                try:
                    await websocket.send_text(message)
                    sent_count += 1
                except Exception as e:
                    logger.warning(f"⚠️ Failed to send update to client: {e}")
                    disconnected.append(websocket)

            logger.info(
                f"📤 Broadcasted to {sent_count} clients, {len(disconnected)} disconnected"
            )

            # Remove disconnected clients
            for ws in disconnected:
                self.disconnect(ws, job_id)

        except Exception as e:
            logger.error(f"❌ Error broadcasting to job {job_id}: {e}")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    logger.info("🚀 Starting Agents as Tools API Service")
    yield
    logger.info("👋 Shutting down Agents as Tools API Service")


# Create FastAPI app
app = FastAPI(
    title="ETL Code Generation API - Agents as Tools",
    description="API service for ETL code generation using Agents as Tools pattern",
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

# WebSocket manager
websocket_manager = WebSocketManager()


async def trigger_orchestrator(job_id: str, request: CodeGenerationRequest):
    """Trigger the Agents as Tools orchestrator service to process the job (non-blocking)."""

    try:
        logger.info(f"📤 Triggering Agents as Tools orchestrator for job {job_id}")

        # Create request payload (no callback URL needed)
        payload = {"job_id": job_id, "request_data": request.model_dump()}
        logger.info(f"📤 Orchestrator request payload: {payload}")
        # Make non-blocking HTTP request to orchestrator service
        timeout = httpx.Timeout(timeout=30.0)  # Short timeout for initial request
        async with httpx.AsyncClient(timeout=timeout) as client:
            response = await client.post(
                f"{ORCHESTRATOR_URL}/process-job", json=payload
            )

            if response.status_code == 200:
                logger.info(f"✅ Orchestrator accepted job {payload} for processing")

                # Update job status to processing
                await database.update_job_status(
                    job_id,
                    status="processing",
                    current_step="Orchestrator started successfully",
                    progress=5.0,
                    current_agent="orchestrator",
                )

                # Initial progress will be detected by DynamoDB polling
                logger.info(
                    f"📊 Initial job state set in DynamoDB - polling will detect changes"
                )

            else:
                logger.error(
                    f"❌ Orchestrator rejected job {response.status_code}: {response.text}"
                )
                await database.mark_job_failed(
                    job_id,
                    f"Orchestrator rejected job: HTTP {response.status_code}",
                    {"response_text": response.text},
                )

                # Job failure will be detected by DynamoDB polling
                logger.info(
                    f"📊 Job failure set in DynamoDB - polling will detect changes"
                )

    except httpx.TimeoutException:
        # This is expected for long-running jobs - orchestrator accepted but is still processing
        logger.info(
            f"⏱️ Orchestrator request timed out for job {job_id} - this is normal for long-running jobs"
        )

        # Don't set any progress here - let the orchestrator's callback handler manage all progress updates
        # The orchestrator is working and will send real-time updates via its callback handler
        logger.info(f"📊 Orchestrator callback handler will provide progress updates")

        # Job timeout status will be detected by DynamoDB polling
        logger.info(
            f"📊 Job timeout status set in DynamoDB - polling will detect changes"
        )

    except httpx.ConnectError as e:
        logger.error(
            f"❌ Failed to connect to orchestrator at {ORCHESTRATOR_URL} for job {job_id}: {str(e)}"
        )
        logger.error(f"🔍 Connection details: URL={ORCHESTRATOR_URL}, Error={str(e)}")
        await database.mark_job_failed(
            job_id,
            f"Failed to connect to orchestrator at {ORCHESTRATOR_URL}: {str(e)}",
            {
                "error_type": "connection_error",
                "orchestrator_url": ORCHESTRATOR_URL,
                "error_details": str(e),
            },
        )

        # Job failure will be detected by DynamoDB polling
        logger.info(
            f"📊 Job connection failure set in DynamoDB - polling will detect changes"
        )
    except Exception as e:
        logger.error(
            f"❌ Failed to communicate with orchestrator for job {job_id}: {str(e)}"
        )
        logger.error(
            f"🔍 Communication details: URL={ORCHESTRATOR_URL}, Error type={type(e).__name__}"
        )
        await database.mark_job_failed(
            job_id,
            f"Failed to reach orchestrator: {str(e)}",
            {
                "error_type": "communication_error",
                "orchestrator_url": ORCHESTRATOR_URL,
                "error_details": str(e),
            },
        )

        # Job failure will be detected by DynamoDB polling
        logger.info(
            f"� Job communication failure set in DynamoDB - polling will detect changes"
        )


@app.post("/code-generation/generate-code", response_model=CodeGenerationResponse)
async def generate_transformation_code(request: CodeGenerationRequest):
    """Generate ETL transformation code using Agents as Tools orchestrator."""

    try:
        # Extract migration ID from paths - handle both full S3 paths and relative paths
        import re

        # Check if we have relative paths (new format) or full S3 paths (old format)
        if request.source_schema_path.startswith("s3://"):
            # Old format - extract migration ID from full S3 path
            migration_id_match = re.search(
                r"/([a-f0-9-]{36})/", request.source_schema_path
            )
            if migration_id_match:
                job_id = migration_id_match.group(1)
                logger.info(f"🔍 Extracted migration ID from S3 path: {job_id}")
            else:
                job_id = str(uuid.uuid4())
                logger.warning(
                    f"⚠️ Could not extract migration ID from S3 path, using UUID: {job_id}"
                )
        else:
            # New format - extract migration ID from relative path
            migration_id_match = re.search(
                r"^([a-f0-9-]{36})/", request.source_schema_path
            )
            if migration_id_match:
                job_id = migration_id_match.group(1)
                logger.info(f"🔍 Extracted migration ID from relative path: {job_id}")
            else:
                job_id = str(uuid.uuid4())
                logger.warning(
                    f"⚠️ Could not extract migration ID from relative path, using UUID: {job_id}"
                )

        logger.info(f"🚀 API received request - Job ID: {job_id}")
        logger.info(f"📁 Source (received): {request.source_schema_path}")
        logger.info(f"📁 Target (received): {request.target_schema_path}")
        logger.info(f"📁 Migration (received): {request.migration_mapping_path}")

        # Construct full S3 paths using correct bucket name from config
        request_data = request.model_dump()

        # Build source schema path if it's relative
        if not request.source_schema_path.startswith("s3://"):
            full_source_path = f"s3://{config.s3_bucket}/{request.source_schema_path}"
            request_data["source_schema_path"] = full_source_path
            logger.info(f"🔧 Constructed source schema path: {full_source_path}")

        # Build migration mapping path if it's relative
        if not request.migration_mapping_path.startswith("s3://"):
            full_mapping_path = (
                f"s3://{config.s3_bucket}/{request.migration_mapping_path}"
            )
            request_data["migration_mapping_path"] = full_mapping_path
            logger.info(f"🔧 Constructed migration mapping path: {full_mapping_path}")

        # Handle lookup-schema-id or auto-discover for target schema path construction

        if request.target_schema_path in ["auto-discover", "lookup-schema-id"]:
            logger.info(f"🔍 Looking up schema_id for migration: {job_id}")

            try:
                # Query ETL status table to get schema_id
                etl_status_record = await database.get_etl_status_record(job_id)

                if etl_status_record:
                    schema_id = etl_status_record.get("schema_id", {})
                    owner = etl_status_record.get("owner", {})

                    # Extract values from DynamoDB format
                    if isinstance(schema_id, dict) and "S" in schema_id:
                        schema_id_value = schema_id["S"]
                    else:
                        schema_id_value = str(schema_id) if schema_id else None

                    if isinstance(owner, dict) and "S" in owner:
                        owner_value = owner["S"]
                    else:
                        owner_value = str(owner) if owner else None

                    if schema_id_value and owner_value:
                        schema_bucket = os.getenv("SCHEMA_BUCKET")

                        if schema_bucket:
                            # Construct proper target schema path using schema bucket
                            constructed_path = f"s3://{schema_bucket}/schemas/{owner_value}/{schema_id_value}/schema.json"
                            logger.info(
                                f"🔧 Constructed target schema path: {constructed_path} (owner: {owner_value}, schema: {schema_id_value})"
                            )

                            # Update the request data with the constructed path
                            request_data["target_schema_path"] = constructed_path
                        else:
                            logger.error(
                                "❌ SCHEMA_BUCKET environment variable not set"
                            )
                            raise HTTPException(
                                status_code=500,
                                detail="SCHEMA_BUCKET environment variable not configured",
                            )
                    else:
                        logger.error(
                            f"❌ Missing schema_id or owner in ETL status record: schema_id={schema_id_value}, owner={owner_value}"
                        )
                        raise HTTPException(
                            status_code=400,
                            detail="ETL status record missing required schema_id or owner field",
                        )
                else:
                    logger.error(
                        f"❌ ETL status record not found for migration: {job_id}"
                    )
                    raise HTTPException(
                        status_code=404,
                        detail=f"ETL status record not found for migration {job_id}",
                    )

            except HTTPException:
                raise
            except Exception as e:
                logger.error(f"❌ Error looking up schema_id: {str(e)}")
                raise HTTPException(
                    status_code=500, detail=f"Failed to lookup schema_id: {str(e)}"
                )

        # Create updated request object with full S3 paths
        updated_request = CodeGenerationRequest(**request_data)

        # Create job record in database using migration ID as job ID
        await database.create_job_record(job_id, request_data)

        # Trigger orchestrator with updated request containing full S3 paths
        asyncio.create_task(trigger_orchestrator(job_id, updated_request))

        # Return immediate response
        logger.info(f"✅ API returning job_id {job_id} - orchestrator started")

        return CodeGenerationResponse(
            job_id=job_id,
            status="processing",
            created_at=datetime.utcnow(),
            generated_files=[],
            processing_stats={
                "pipeline_type": "Agents as Tools",
                "estimated_duration": "5-10 minutes",
                "total_agents": 6,
            },
        )

    except Exception as e:
        logger.error(f"❌ API error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-generation/jobs/{job_id}/status", response_model=JobStatusResponse)
async def get_job_status(job_id: str):
    """Get job status from database."""

    try:
        job_record = await database.get_job_record(job_id)

        if not job_record:
            raise HTTPException(status_code=404, detail="Job not found")

        progress = float(job_record.get("overall_progress", 0.0))

        return JobStatusResponse(
            job_id=job_id,
            status=job_record.get("status", "unknown"),
            progress=progress,
            current_step=job_record.get("current_step", "Processing..."),
            created_at=datetime.fromisoformat(job_record.get("created_at")),
            updated_at=datetime.fromisoformat(job_record.get("updated_at")),
            estimated_completion=None,
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error getting job status: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-generation/jobs/{job_id}", response_model=CodeGenerationResponse)
async def get_job_details(job_id: str):
    """Get detailed job information from dedicated code generation table."""

    try:
        job_record = await database.get_job_record(job_id)

        if not job_record:
            raise HTTPException(
                status_code=404, detail=f"Code generation job {job_id} not found"
            )

        # Parse generated files
        generated_files = []
        for file_info in job_record.get("generated_files", []):
            generated_files.append(GeneratedFile(**file_info))

        # Parse validation results
        validation_results = None
        if job_record.get("validation_results"):
            validation_data = job_record["validation_results"]
            validation_results = ValidationResult(
                is_valid=validation_data.get("is_valid", False),
                syntax_errors=validation_data.get("syntax_errors", []),
                quality_score=float(validation_data.get("overall_score", 0.0)),
                warnings=validation_data.get("warnings", []),
                suggestions=validation_data.get("suggestions", []),
            )

        return CodeGenerationResponse(
            job_id=job_record["job_id"],
            status=job_record.get("status", "unknown"),
            created_at=datetime.fromisoformat(job_record.get("created_at")),
            completed_at=datetime.fromisoformat(job_record["completed_at"])
            if job_record.get("completed_at")
            else None,
            updated_at=datetime.fromisoformat(job_record.get("updated_at"))
            if job_record.get("updated_at")
            else datetime.fromisoformat(job_record.get("created_at")),
            overall_progress=float(job_record.get("overall_progress", 0.0)),
            current_step=job_record.get("current_step"),
            current_agent=job_record.get("current_agent"),
            generated_files=generated_files,
            validation_results=validation_results,
            download_url=job_record.get("download_url"),
            processing_stats=job_record.get("processing_stats", {}),
            error_message=job_record.get("error_message"),
            error_details=job_record.get("error_details"),
        )

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error getting job details: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/code-generation/jobs")
async def list_jobs(limit: int = 50, status: str = None):
    """List jobs from database."""

    try:
        jobs = await database.list_jobs(status_filter=status, limit=limit)

        formatted_jobs = []
        for job in jobs:
            formatted_jobs.append(
                {
                    "job_id": job["job_id"],
                    "status": job.get("status", "unknown"),
                    "created_at": job.get("created_at"),
                    "updated_at": job.get("updated_at"),
                    "current_step": job.get("current_step", ""),
                    "progress": float(job.get("overall_progress", 0.0)),
                    "files_generated": len(job.get("generated_files", [])),
                    "codes_generated": len(
                        job.get("generated_files", [])
                    ),  # Frontend expects this field
                    "current_agent": job.get("current_agent", ""),
                }
            )

        return {
            "jobs": formatted_jobs,
            "total": len(formatted_jobs),
            "pipeline_type": "Agents as Tools",
        }

    except Exception as e:
        logger.error(f"❌ Error listing jobs: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.websocket("/code-generation/ws/{job_id}")
async def websocket_endpoint(websocket: WebSocket, job_id: str):
    """WebSocket endpoint for real-time job progress updates with keep-alive."""
    await websocket_manager.connect(websocket, job_id)

    try:
        # Send current status immediately
        job_record = await database.get_job_record(job_id)
        if job_record:
            initial_update = {
                "job_id": job_id,
                "status": job_record.get("status"),
                "progress": float(job_record.get("overall_progress", 0)),
                "message": job_record.get("current_step", "Processing..."),
                "current_agent": job_record.get("current_agent"),
                "codes_generated": len(job_record.get("generated_files", [])),
            }
            # Convert any Decimal objects before sending
            serializable_initial_update = convert_decimals(initial_update)
            await websocket.send_text(json.dumps(serializable_initial_update))

        # Enhanced DynamoDB polling with change detection
        ping_interval = 30  # Send ping every 30 seconds
        poll_interval_active = 3  # Poll every 3 seconds for active jobs
        poll_interval_completed = 15  # Poll every 15 seconds for completed jobs
        last_ping = 0
        last_poll = 0

        while True:
            try:
                # Wait for client message or timeout after 2 seconds
                message = await asyncio.wait_for(websocket.receive_text(), timeout=2.0)

                # Handle ping/pong or other client messages
                if message == "ping":
                    await websocket.send_text("pong")

            except asyncio.TimeoutError:
                # No message from client - this is normal, continue with polling
                import time

                current_time = time.time()

                # Send periodic ping to keep connection alive
                if current_time - last_ping >= ping_interval:
                    try:
                        await websocket.send_text(
                            json.dumps({"type": "ping", "timestamp": current_time})
                        )
                        last_ping = current_time
                    except Exception as e:
                        logger.warning(f"⚠️ Failed to send ping to {job_id}: {e}")
                        break

                # Determine polling frequency based on job status
                job_record = await database.get_job_record(job_id)
                if not job_record:
                    logger.warning(f"⚠️ Job {job_id} not found in database")
                    break

                job_status = job_record.get("status", "unknown")
                current_poll_interval = (
                    poll_interval_completed
                    if job_status in ["completed", "failed"]
                    else poll_interval_active
                )

                # Check for job changes with smart polling interval
                if current_time - last_poll >= current_poll_interval:
                    try:
                        # Use the enhanced change detection
                        changes_detected = (
                            await websocket_manager.check_and_broadcast_job_changes(
                                job_id
                            )
                        )

                        if changes_detected:
                            logger.info(f"📊 Broadcasted changes for job {job_id}")

                        last_poll = current_time

                        # If job is completed or failed, we can close the connection
                        if job_status in ["completed", "failed"]:
                            logger.info(
                                f"🏁 Job {job_id} finished with status {job_status}, closing WebSocket"
                            )
                            break

                    except Exception as e:
                        logger.warning(
                            f"⚠️ Failed to poll job changes for {job_id}: {e}"
                        )

            except Exception as e:
                logger.warning(f"⚠️ WebSocket receive error for {job_id}: {e}")
                break

    except WebSocketDisconnect:
        logger.info(f"🔌 WebSocket client disconnected for job {job_id}")
        websocket_manager.disconnect(websocket, job_id)
    except Exception as e:
        logger.error(f"❌ WebSocket error for job {job_id}: {str(e)}")
        websocket_manager.disconnect(websocket, job_id)


@app.get("/code-generation/jobs/{job_id}/files/{file_name}/content")
async def get_file_content(job_id: str, file_name: str):
    """Get the actual content of a generated file from S3."""
    try:
        import boto3
        from shared.config import config

        # Create S3 client
        s3_client = boto3.client("s3", **config.get_aws_config())

        # Construct S3 key using migration structure
        s3_key = f"{job_id}/generated_code/{file_name}"

        try:
            # Try to get the actual file from S3
            response = s3_client.get_object(Bucket=config.s3_bucket, Key=s3_key)
            content = response["Body"].read().decode("utf-8")

            return {
                "job_id": job_id,
                "file_name": file_name,
                "content": content,
                "size": len(content),
                "source": "s3",
            }

        except s3_client.exceptions.NoSuchKey:
            # File doesn't exist yet, return mock content
            mock_content = f"""# Generated ETL Code: {file_name}
# Job ID: {job_id}
# File: s3://{config.s3_bucket}/etl_code/{job_id}/{file_name}

import pandas as pd
import awswrangler as wr
import logging
from datetime import datetime
from typing import Dict, Any

def transform_{file_name.replace("_etl.py", "")}(input_csv_path: str, output_csv_path: str) -> bool:
    \"\"\"Transform {file_name.replace("_etl.py", "")} data from source to target format.\"\"\"
    logger = logging.getLogger(__name__)
    
    try:
        # Read CSV from S3 or local path
        if input_csv_path.startswith('s3://'):
            df = wr.s3.read_csv(input_csv_path)
        else:
            df = pd.read_csv(input_csv_path)
        
        logger.info(f"Loaded {{len(df)}} rows from {{input_csv_path}}")
        
        # Apply transformations based on migration plan
        # Column renaming and type conversions would be implemented here
        # This is auto-generated based on your schema configuration
        
        # Example transformation (actual mappings from your migration file):
        column_mappings = {{
            # These would be the actual mappings from your migration_mapping.json
            'source_column_1': 'target_column_1',
            'source_column_2': 'target_column_2'
        }}
        
        # Apply column renames
        df = df.rename(columns=column_mappings)
        
        # Data type conversions
        # df['target_column_1'] = df['target_column_1'].astype('string')
        # df['target_column_2'] = df['target_column_2'].astype('int64')
        
        # Write result
        if output_csv_path.startswith('s3://'):
            wr.s3.to_csv(df, output_csv_path, index=False)
        else:
            df.to_csv(output_csv_path, index=False)
        
        logger.info(f"Saved {{len(df)}} rows to {{output_csv_path}}")
        return True
        
    except Exception as e:
        logger.error(f"Error transforming {file_name.replace("_etl.py", "")}: {{str(e)}}")
        return False

if __name__ == "__main__":
    import sys
    if len(sys.argv) != 3:
        print("Usage: python {file_name} <input_path> <output_path>")
        sys.exit(1)
    
    input_path = sys.argv[1]
    output_path = sys.argv[2]
    
    success = transform_{file_name.replace("_etl.py", "")}(input_path, output_path)
    if success:
        print("ETL transformation completed successfully")
    else:
        print("ETL transformation failed")
        sys.exit(1)
"""

            return {
                "job_id": job_id,
                "file_name": file_name,
                "content": mock_content,
                "size": len(mock_content),
                "source": "mock",
            }

    except Exception as e:
        logger.error(f"❌ Error getting file content: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "ETL Code Generation API",
        "version": "1.0.0",
        "pattern": "Agents as Tools",
        "orchestrator_url": ORCHESTRATOR_URL,
        "features": [
            "Real-time progress updates",
            "WebSocket support",
            "Agent execution tracking",
            "Dynamic table processing",
            "File content viewer",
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
