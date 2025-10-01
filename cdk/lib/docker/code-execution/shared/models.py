"""Shared data models for code execution services."""

from datetime import datetime
from typing import Dict, Any, List, Optional
from pydantic import BaseModel, Field
from enum import Enum


class ExecutionStatus(str, Enum):
    """Execution status enumeration."""

    NOT_STARTED = "not_started"
    QUEUED = "queued"
    RUNNING = "running"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class ResourceConfig(BaseModel):
    """Resource configuration for execution."""

    memory_mb: int = Field(default=4096, description="Memory limit in MB")
    cpu_cores: int = Field(default=2, description="CPU core count")
    timeout_seconds: int = Field(
        default=1800, description="Execution timeout in seconds"
    )


class ExecutionRequest(BaseModel):
    """Request model for starting code execution."""

    migration_id: str = Field(..., description="Migration ID")
    file_name: str = Field(
        ..., description="Generated file name (e.g., customers_etl.py)"
    )
    table_name: str = Field(..., description="Table name (e.g., customers)")
    resource_config: Optional[ResourceConfig] = Field(
        default=None, description="Resource configuration"
    )
    priority: int = Field(default=1, description="Execution priority (1=low, 5=high)")


class ExecutionResponse(BaseModel):
    """Response model for execution requests."""

    execution_id: str
    status: ExecutionStatus
    created_at: datetime
    migration_id: str
    file_name: str
    table_name: str
    input_path: str
    output_path: str
    log_path: Optional[str] = None
    estimated_duration: Optional[int] = None  # seconds


class ExecutionStatusResponse(BaseModel):
    """Response model for execution status queries."""

    execution_id: str
    status: ExecutionStatus
    progress: float = Field(ge=0.0, le=100.0, description="Progress percentage")
    current_step: str
    created_at: datetime
    updated_at: datetime
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    estimated_completion: Optional[datetime] = None


class ExecutionMetrics(BaseModel):
    """Execution metrics and statistics."""

    rows_processed: int = 0
    input_file_size: int = 0  # bytes
    output_file_size: int = 0  # bytes
    memory_used_mb: int = 0
    cpu_usage_percent: float = 0.0
    execution_time_seconds: int = 0
    throughput_rows_per_second: float = 0.0


class ExecutionResult(BaseModel):
    """Complete execution result."""

    execution_id: str
    status: ExecutionStatus
    created_at: datetime
    completed_at: Optional[datetime] = None
    migration_id: str
    file_name: str
    table_name: str
    input_path: str
    output_path: str
    log_path: Optional[str] = None
    metrics: ExecutionMetrics
    error_message: Optional[str] = None
    error_details: Optional[Dict[str, Any]] = None
    ai_analysis: Optional[Dict[str, Any]] = None


class FailureAnalysisRequest(BaseModel):
    """Request model for AI failure analysis."""

    execution_id: str
    error_message: str
    error_logs: Optional[str] = None
    execution_context: Optional[Dict[str, Any]] = None


class FailureAnalysisResponse(BaseModel):
    """Response model for AI failure analysis."""

    execution_id: str
    root_cause: str
    recommendations: List[str]
    suggested_fixes: List[str]
    retry_strategy: Dict[str, Any]
    resource_adjustments: Optional[ResourceConfig] = None
    confidence_score: float = Field(ge=0.0, le=1.0)


class MigrationExecutionSummary(BaseModel):
    """Summary of all executions for a migration."""

    migration_id: str
    total_files: int
    executions: List[Dict[str, Any]]
    overall_status: str
    completed_count: int
    failed_count: int
    running_count: int
    pending_count: int
    last_updated: datetime


class BatchExecutionRequest(BaseModel):
    """Request model for batch execution."""

    migration_id: str
    file_selections: List[str] = Field(
        default=[], description="Specific files to execute, empty means all"
    )
    execution_strategy: str = Field(
        default="parallel", description="parallel, sequential, or dependency_based"
    )
    max_parallel: int = Field(default=3, description="Maximum parallel executions")
    resource_config: Optional[ResourceConfig] = None


class ExecutionProgressUpdate(BaseModel):
    """Real-time execution progress update."""

    execution_id: str
    status: ExecutionStatus
    progress: float
    current_step: str
    rows_processed: int = 0
    estimated_completion: Optional[datetime] = None
    message: Optional[str] = None
    timestamp: datetime = Field(default_factory=datetime.utcnow)


# Database record models (for DynamoDB)
class ExecutionRecord(BaseModel):
    """DynamoDB execution record model."""

    execution_id: str
    migration_id: str
    file_name: str
    table_name: str
    status: str
    created_at: str  # ISO format
    updated_at: str  # ISO format
    started_at: Optional[str] = None
    completed_at: Optional[str] = None

    # Execution details
    input_path: str
    output_path: str
    log_path: Optional[str] = None

    # Progress tracking
    progress: float = 0.0
    current_step: str = "Initializing"

    # Resource configuration
    memory_mb: int = 4096
    cpu_cores: int = 2
    timeout_seconds: int = 1800

    # Results and metrics
    rows_processed: int = 0
    input_file_size: int = 0
    output_file_size: int = 0
    execution_time_seconds: int = 0

    # Error handling
    error_message: Optional[str] = None
    error_details: Optional[Dict[str, Any]] = None
    retry_count: int = 0
    max_retries: int = 3

    # AI analysis
    ai_analysis: Optional[Dict[str, Any]] = None
    failure_recommendations: Optional[List[str]] = None


class OptimizationSuggestion(BaseModel):
    """AI-powered optimization suggestion."""

    execution_id: str
    suggestion_type: str  # memory, cpu, code, data
    description: str
    implementation: str
    expected_improvement: str
    confidence: float = Field(ge=0.0, le=1.0)
    priority: int = Field(ge=1, le=5)
