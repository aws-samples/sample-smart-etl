from fastapi import APIRouter, HTTPException, Request, Depends
from pydantic import BaseModel, validator
from typing import List, Optional, Tuple
import asyncio
import json
import os
from datetime import datetime, timedelta
from .common import handle_errors, AWSClientFactory, check_rate_limit, logger
from .utilities import config

# Configuration
ETL_BUCKET = config.etl_bucket
GLUE_JOB_NAME = config.glue_job_name
# Database secret configuration - uses full ARN for consistency across all components
# ARN format: arn:aws:secretsmanager:region:account:secret:name-suffix
DATABASE_SECRET_ARN = config.database_secret_arn
DATABASE_NAME = config.database_name
DATABASE_CONNECTION_NAME = config.database_connection_name
MAX_CONCURRENT_JOBS = int(os.environ.get('MAX_CONCURRENT_JOBS', '5'))
JOB_TIMEOUT_HOURS = int(os.environ.get('JOB_TIMEOUT_HOURS', '2'))

# Constants
GLUE_STATUS_MAPPING = {
    'STARTING': 'RUNNING',
    'RUNNING': 'RUNNING',
    'STOPPING': 'RUNNING',
    'STOPPED': 'CANCELLED',
    'SUCCEEDED': 'COMPLETED',
    'FAILED': 'FAILED',
    'TIMEOUT': 'FAILED'
}


# Pydantic models
class ETLJobRequest(BaseModel):
    s3Path: Optional[str] = None
    migrationId: Optional[str] = None
    selectedFiles: Optional[List[str]] = None
    
    @validator('selectedFiles')
    def validate_selected_files(cls, v):
        if v is not None and len(v) > 100:
            raise ValueError('Too many files selected (max 100)')
        return v

class ETLJobResponse(BaseModel):
    jobId: str
    status: str
    message: Optional[str] = None

class ETLJobStatusResponse(BaseModel):
    jobId: str
    status: str
    message: Optional[str] = None
    progress: Optional[int] = None

# Job storage for tracking ETL jobs
class JobStorage:
    def __init__(self):
        self.jobs = {}
        self.max_jobs = 1000
    
    def store_job(self, job_id: str, job_data: dict):
        if len(self.jobs) >= self.max_jobs:
            self._cleanup_old_jobs()
        
        timestamp = datetime.utcnow().isoformat()
        job_data.update({
            'createdAt': timestamp,
            'updatedAt': timestamp
        })
        self.jobs[job_id] = job_data
    
    def get_job(self, job_id: str) -> Optional[dict]:
        return self.jobs.get(job_id)
    
    def update_job(self, job_id: str, updates: dict):
        if job_id in self.jobs:
            self.jobs[job_id].update(updates)
            self.jobs[job_id]['updatedAt'] = datetime.utcnow().isoformat()
    
    def get_running_jobs_count(self) -> int:
        return sum(1 for job in self.jobs.values() if job.get('status') == 'RUNNING')
    
    def _cleanup_old_jobs(self):
        """Remove jobs older than 24 hours."""
        cutoff = datetime.utcnow() - timedelta(hours=24)
        to_remove = []
        
        for job_id, job_data in self.jobs.items():
            try:
                created_at = datetime.fromisoformat(job_data.get('createdAt', ''))
                if created_at < cutoff:
                    to_remove.append(job_id)
            except (ValueError, TypeError):
                to_remove.append(job_id)
        
        for job_id in to_remove:
            del self.jobs[job_id]
        
        if to_remove:
            logger.info(f"Cleaned up {len(to_remove)} old jobs")

# Global instances
job_storage = JobStorage()
etl_router = APIRouter(dependencies=[Depends(check_rate_limit)])

# Helper functions
async def get_actual_running_jobs_count() -> int:
    """Get the actual count of running jobs from Glue."""
    try:
        glue_client = AWSClientFactory.get_glue_client()
        response = glue_client.get_job_runs(
            JobName=GLUE_JOB_NAME,
            MaxResults=50
        )
        
        running_count = sum(1 for job_run in response.get('JobRuns', []) 
                          if job_run.get('JobRunState') in ['STARTING', 'RUNNING'])
        
        logger.info(f"Actual running jobs count from Glue: {running_count}")
        return running_count
        
    except Exception as e:
        logger.warning(f"Failed to get running jobs count from Glue: {str(e)}")
        return job_storage.get_running_jobs_count()

def calculate_progress_and_message(elapsed_minutes):
    """Calculate progress and message based on elapsed time."""
    if elapsed_minutes < 2:
        progress = min(25, 15 + (elapsed_minutes * 5))
        message = "Reading CSV files..."
    elif elapsed_minutes < 5:
        progress = min(50, 25 + ((elapsed_minutes - 2) * 8))
        message = "Processing data transformations..."
    elif elapsed_minutes < 10:
        progress = min(85, 50 + ((elapsed_minutes - 5) * 7))
        message = "Loading data into database..."
    else:
        progress = min(95, 85 + ((elapsed_minutes - 10) * 2))
        message = "Finalizing data load..."
    
    return int(progress), message

def create_job_arguments(request: ETLJobRequest) -> dict:
    """Create Glue job arguments from request."""
    job_arguments = {
        "--job-language": "python",
        "--enable-glue-datacatalog": "true",
        "--enable-continuous-cloudwatch-log": "true",
        "--enable-metrics": "true",
        "--job-bookmark-option": "job-bookmark-disable"
    }
    
    # Set source path
    if request.migrationId:
        job_arguments["--migration_id"] = request.migrationId
        job_arguments["--csv_path"] = f"s3://{ETL_BUCKET}/{request.migrationId}"
    else:
        job_arguments["--csv_path"] = request.s3Path
    
    # Add selected files
    if request.selectedFiles:
        job_arguments["--selected_files"] = json.dumps(request.selectedFiles)
    
    # Add database configuration from environment variables
    if DATABASE_NAME:
        job_arguments["--target_db"] = DATABASE_NAME
    if DATABASE_SECRET_ARN:
        # Pass the full database secret ARN to Glue job for credential retrieval
        job_arguments["--secret_arn"] = DATABASE_SECRET_ARN
    
    return job_arguments

def validate_database_config():
    """Validate database configuration by checking if secret exists."""
    if not DATABASE_SECRET_ARN:
        logger.error("Database secret ARN not configured")
        raise HTTPException(
            status_code=500,
            detail="Database configuration missing: DATABASE_SECRET_ARN not set"
        )
    
    try:
        secrets_client = AWSClientFactory.get_secrets_client()
        secrets_client.get_secret_value(SecretId=DATABASE_SECRET_ARN)
        logger.info(f"Database secret validation successful: {DATABASE_SECRET_ARN}")
    except Exception as e:
        logger.error(f"Database configuration validation failed: {str(e)}")
        raise HTTPException(
            status_code=400,
            detail=f"Invalid database configuration: {str(e)}"
        )

def handle_glue_error(glue_error: Exception):
    """Handle Glue-specific errors with appropriate HTTP responses."""
    logger.error(f"Glue operation failed: {str(glue_error)}")
    
    error_code = getattr(glue_error, 'response', {}).get('Error', {}).get('Code', 'Unknown')
    error_message = getattr(glue_error, 'response', {}).get('Error', {}).get('Message', str(glue_error))
    
    if error_code == 'EntityNotFoundException':
        raise HTTPException(
            status_code=404,
            detail=f"Glue job '{GLUE_JOB_NAME}' not found. Please check job configuration."
        )
    elif error_code == 'InvalidInputException':
        raise HTTPException(
            status_code=400,
            detail=f"Invalid job parameters: {error_message}"
        )
    else:
        raise HTTPException(
            status_code=500,
            detail=f"Glue job operation failed ({error_code}): {error_message}"
        )

# API Endpoints
@etl_router.get("/health")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "etl_router",
        "active_jobs": job_storage.get_running_jobs_count(),
        "total_jobs": len(job_storage.jobs),
        "timestamp": datetime.utcnow().isoformat()
    }

@etl_router.post("/trigger", response_model=ETLJobResponse)
@handle_errors
async def trigger_etl_job(request: ETLJobRequest, http_request: Request):
    """Trigger an ETL job for the specified S3 path or migration ID and files."""
    # Validate request
    if not request.s3Path and not request.migrationId:
        raise HTTPException(
            status_code=400,
            detail="Either s3Path or migrationId must be provided"
        )
    
    # Check concurrent job limit
    running_jobs_count = await get_actual_running_jobs_count()
    if running_jobs_count >= MAX_CONCURRENT_JOBS:
        raise HTTPException(
            status_code=429, 
            detail=f"Maximum concurrent jobs ({MAX_CONCURRENT_JOBS}) reached. Currently running: {running_jobs_count}"
        )
    
    # Validate database configuration from environment variables
    validate_database_config()
    
    try:
        glue_client = AWSClientFactory.get_glue_client()
        job_arguments = create_job_arguments(request)
        
        logger.info(f"Starting ETL job with arguments: {job_arguments}")
        
        # Start Glue job
        response = glue_client.start_job_run(
            JobName=GLUE_JOB_NAME,
            Arguments=job_arguments,
            Timeout=JOB_TIMEOUT_HOURS * 60,
            MaxCapacity=2.0
        )
        
        glue_job_run_id = response['JobRunId']
        logger.info(f"Glue job started successfully: {glue_job_run_id}")
        
        # Store job record
        job_record = {
            "jobId": glue_job_run_id,
            "status": "RUNNING",
            "sourceType": "s3" if request.s3Path else "migration",
            "sourcePath": request.s3Path or f"migration://{request.migrationId}",
            "selectedFiles": request.selectedFiles or [],
            "progress": 10,
            "message": f"Glue job started: {glue_job_run_id}"
        }
        
        job_storage.store_job(glue_job_run_id, job_record)
        
        # Start polling asynchronously
        asyncio.create_task(poll_glue_job_status(glue_job_run_id))
        
        return ETLJobResponse(
            jobId=glue_job_run_id,
            status="RUNNING",
            message="ETL job started successfully"
        )
        
    except HTTPException:
        raise
    except Exception as glue_error:
        handle_glue_error(glue_error)

@etl_router.get("/status/{job_id}", response_model=ETLJobStatusResponse)
@handle_errors
async def get_etl_job_status(job_id: str, request: Request):
    """Get the status of an ETL job."""
    logger.info(f"Getting status for job ID: {job_id}")
    
    # First check JobStorage
    job_record = job_storage.get_job(job_id)
    
    if job_record:
        logger.info(f"Found job {job_id} in JobStorage with status: {job_record.get('status')}")
        return ETLJobStatusResponse(
            jobId=job_record["jobId"],
            status=job_record["status"],
            message=job_record.get("message"),
            progress=job_record.get("progress")
        )
    
    # Fallback: query Glue directly
    try:
        logger.info(f"Job {job_id} not in JobStorage, querying Glue directly")
        glue_client = AWSClientFactory.get_glue_client()
        response = glue_client.get_job_run(JobName=GLUE_JOB_NAME, RunId=job_id)
        
        job_run = response['JobRun']
        glue_status = job_run.get('JobRunState', 'UNKNOWN')
        api_status = GLUE_STATUS_MAPPING.get(glue_status, 'UNKNOWN')
        
        # Calculate progress
        progress = {
            'STARTING': 10,
            'RUNNING': 50,
            'SUCCEEDED': 100,
            'FAILED': 0
        }.get(glue_status, 0)
        
        # Generate message
        if glue_status == 'SUCCEEDED':
            message = "Job completed successfully"
        elif glue_status == 'FAILED':
            error_msg = job_run.get('ErrorMessage', '')
            message = f"Job failed: {error_msg}" if error_msg else "Job failed"
        else:
            message = f"Job {glue_status.lower()}"
        
        logger.info(f"Retrieved job status from Glue for {job_id}: {glue_status}")
        
        return ETLJobStatusResponse(
            jobId=job_id,
            status=api_status,
            message=message,
            progress=progress
        )
        
    except Exception as e:
        error_msg = str(e)
        logger.warning(f"Job {job_id} not found in JobStorage or Glue: {error_msg}")
        
        # Check if it's a Glue EntityNotFoundException
        if "EntityNotFoundException" in error_msg or "Job run not found" in error_msg:
            # Return a "not found" status instead of throwing 404
            return ETLJobStatusResponse(
                jobId=job_id,
                status="NOT_FOUND",
                message="Job not found. It may have been deleted or the ID is incorrect.",
                progress=0
            )
        else:
            # For other errors, still throw 404
            raise HTTPException(status_code=404, detail=f"Job not found: {error_msg}")

@etl_router.delete("/jobs/{job_id}")
@handle_errors
async def cancel_etl_job(job_id: str, request: Request):
    """Cancel a running ETL job."""
    job_record = job_storage.get_job(job_id)
    
    if not job_record:
        raise HTTPException(status_code=404, detail="Job not found")
    
    if job_record["status"] != "RUNNING":
        raise HTTPException(
            status_code=400, 
            detail=f"Job cannot be cancelled. Current status: {job_record['status']}"
        )
    
    try:
        glue_client = AWSClientFactory.get_glue_client()
        glue_client.batch_stop_job_run(JobName=GLUE_JOB_NAME, JobRunIds=[job_id])
        
        job_storage.update_job(job_id, {
            "status": "CANCELLED",
            "message": "Job cancelled by user"
        })
        
        logger.info(f"Cancelled ETL job: {job_id}")
        return {"message": "Job cancellation requested", "jobId": job_id}
        
    except Exception as e:
        logger.error(f"Failed to cancel job {job_id}: {str(e)}")
        raise HTTPException(
            status_code=500,
            detail=f"Failed to cancel job: {str(e)}"
        )

async def poll_glue_job_status(job_id: str):
    """Poll Glue job status with exponential backoff and realistic progress tracking."""
    glue_client = AWSClientFactory.get_glue_client()
    poll_interval = 10
    max_interval = 60
    max_polls = 720  # 2 hours max
    poll_count = 0
    start_time = datetime.utcnow()
    
    while poll_count < max_polls:
        try:
            await asyncio.sleep(poll_interval)
            poll_count += 1
            
            job_run = glue_client.get_job_run(JobName=GLUE_JOB_NAME, RunId=job_id)
            job_status = job_run['JobRun']['JobRunState']
            elapsed_minutes = (datetime.utcnow() - start_time).total_seconds() / 60
            
            if job_status == "STARTING":
                job_storage.update_job(job_id, {
                    "progress": 15,
                    "message": "Starting ETL job..."
                })
                
            elif job_status == "RUNNING":
                progress, message = calculate_progress_and_message(elapsed_minutes)
                job_storage.update_job(job_id, {
                    "progress": progress,
                    "message": message
                })
                poll_interval = min(max_interval, poll_interval + 2)
                
            elif job_status == "SUCCEEDED":
                job_storage.update_job(job_id, {
                    "status": "COMPLETED",
                    "progress": 100,
                    "message": "Load completed successfully"
                })
                logger.info(f"ETL job {job_id} completed successfully in {elapsed_minutes:.1f} minutes")
                break
                
            elif job_status in ["FAILED", "TIMEOUT", "STOPPED"]:
                error_message = job_run['JobRun'].get('ErrorMessage', 'Unknown error')
                job_storage.update_job(job_id, {
                    "status": "FAILED",
                    "message": f"ETL job {job_status.lower()}: {error_message}"
                })
                logger.error(f"ETL job {job_id} failed after {elapsed_minutes:.1f} minutes: {error_message}")
                break
                
        except Exception as e:
            logger.warning(f"Error polling job {job_id}: {str(e)}")
            continue
    
    # Handle timeout
    if poll_count >= max_polls:
        job_storage.update_job(job_id, {
            "status": "FAILED",
            "message": "ETL job monitoring timed out"
        })
        logger.error(f"ETL job {job_id} monitoring timed out after {poll_count} polls")
