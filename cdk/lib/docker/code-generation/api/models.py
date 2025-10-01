from typing import Dict, Any, List, Optional
from pydantic import BaseModel, Field
from datetime import datetime

class CodeGenerationRequest(BaseModel):
    """Request model for code generation - compatible with existing API format."""

    source_schema_path: str = Field(
        ..., description="S3 path to the source schema YAML file"
    )
    target_schema_path: str = Field(
        ..., description="S3 path to the target schema YAML file"
    )
    migration_mapping_path: str = Field(
        ..., description="S3 path to the migration mapping YAML file"
    )
    output_format: str = Field(
        default="python", description="Output format (python, sql, or both)"
    )
    generate_tests: bool = Field(
        default=True, description="Whether to generate test code"
    )
    include_validation: bool = Field(
        default=True, description="Whether to include data validation"
    )


class GeneratedFile(BaseModel):
    """Information about a generated file."""

    name: str = Field(..., description="File name")
    path: str = Field(..., description="S3 path to the file")
    type: str = Field(..., description="File type (python, sql, test, etc.)")
    size: int = Field(..., description="File size in bytes")
    lines: int = Field(..., description="Number of lines in the file")


class ValidationResult(BaseModel):
    """Code validation results."""

    is_valid: bool = Field(..., description="Whether the code is valid")
    syntax_errors: List[str] = Field(
        default_factory=list, description="Syntax errors found"
    )
    quality_score: float = Field(..., description="Code quality score (0-1)")
    warnings: List[str] = Field(default_factory=list, description="Quality warnings")
    suggestions: List[str] = Field(
        default_factory=list, description="Improvement suggestions"
    )


class CodeGenerationResponse(BaseModel):
    """Response model for code generation."""

    job_id: str = Field(..., description="Unique job identifier")
    status: str = Field(
        ..., description="Job status (pending, processing, completed, failed)"
    )
    created_at: datetime = Field(
        default_factory=datetime.utcnow, description="Job creation time"
    )
    completed_at: Optional[datetime] = Field(
        default=None, description="Job completion time"
    )
    updated_at: Optional[datetime] = Field(default=None, description="Last update time")

    # Real-time progress tracking fields (for frontend compatibility)
    overall_progress: float = Field(
        default=0.0, description="Job progress percentage (0-100)"
    )
    current_step: Optional[str] = Field(
        default=None, description="Current processing step"
    )
    current_agent: Optional[str] = Field(
        default=None, description="Currently executing agent"
    )

    # Generated files information
    generated_files: List[GeneratedFile] = Field(
        default_factory=list, description="List of generated files"
    )

    # Validation results
    validation_results: Optional[ValidationResult] = Field(
        default=None, description="Code validation results"
    )

    # Download information
    download_url: Optional[str] = Field(
        default=None, description="URL to download the generated code package"
    )

    # Processing statistics
    processing_stats: Dict[str, Any] = Field(
        default_factory=dict, description="Processing statistics and metrics"
    )

    # Error information (if status is failed)
    error_message: Optional[str] = Field(
        default=None, description="Error message if job failed"
    )
    error_details: Optional[Dict[str, Any]] = Field(
        default=None, description="Detailed error information"
    )


class JobStatusResponse(BaseModel):
    """Response model for job status queries."""

    job_id: str = Field(..., description="Job identifier")
    status: str = Field(..., description="Current job status")
    progress: float = Field(..., description="Job progress percentage (0-100)")
    current_step: str = Field(..., description="Current processing step")
    created_at: datetime = Field(..., description="Job creation time")
    updated_at: datetime = Field(..., description="Last update time")
    estimated_completion: Optional[datetime] = Field(
        default=None, description="Estimated completion time"
    )


class AgentExecution(BaseModel):
    """Information about a single agent execution."""

    agent_name: str = Field(..., description="Name of the agent")
    status: str = Field(
        ..., description="Execution status (pending, running, completed, failed)"
    )
    started_at: datetime = Field(..., description="When the agent started")
    updated_at: datetime = Field(..., description="Last update time")
    result_summary: str = Field(default="", description="Brief summary of agent result")


class AgentToolsJobProgress(BaseModel):
    """Extended job progress tracking for Agents as Tools system."""

    job_id: str
    overall_progress: float = 0.0
    current_phase: str = "initializing"
    current_agent: Optional[str] = None

    # Agent execution tracking
    agent_executions: List[AgentExecution] = Field(default_factory=list)
    orchestrator_status: str = "pending"

    # Tables and files tracking
    tables_identified: int = 0
    files_generated: int = 0
    validation_score: float = 0.0

    # Error details
    error_details: Optional[Dict[str, Any]] = None
    processing_stats: Dict[str, Any] = Field(
        default_factory=lambda: {
            "pipeline_type": "Agents as Tools",
            "total_agents": 6,
            "agents_completed": 0,
        }
    )


class AgentToolsHealthResponse(BaseModel):
    """Health check response for Agents as Tools system."""

    status: str
    service: str
    version: str
    pattern: str = "Agents as Tools"
    timestamp: str = Field(default_factory=lambda: datetime.utcnow().isoformat())

    # Agents as Tools specific health info
    agents: List[str] = Field(
        default_factory=lambda: [
            "schema_reader_agent",
            # "schema_summarizer_agent",
            "migration_planner_agent",
            "code_generator_agent",
            "code_validator_agent",
            "results_aggregator_agent",
        ]
    )
    orchestrator_status: str = "ready"
    orchestrator_available: bool = True


class TableProgress(BaseModel):
    """Progress tracking for individual tables."""

    table_name: str
    source_table: Optional[str] = None
    target_table: Optional[str] = None
    status: str = "pending"  # pending, discovered, planned, generated, validated, completed, failed
    code_generated: bool = False
    code_validated: bool = False
    validation_score: Optional[float] = None
    file_path: Optional[str] = None
    error_message: Optional[str] = None


class DetailedMetrics(BaseModel):
    """Detailed per-table metrics for real-time tracking."""

    # Discovery metrics
    tables_discovered: int = 0
    tables_total: int = 0
    tables_processed: List[TableProgress] = Field(default_factory=list)

    # Generation metrics
    files_generated: int = 0
    files_total: int = 0

    # Validation metrics
    files_validated: int = 0
    validation_passed: int = 0
    validation_failed: int = 0
    average_validation_score: float = 0.0

    # Agent metrics
    agents_completed: int = 0
    agents_total: int = 6

    # Current processing
    current_table: Optional[str] = None
    current_operation: Optional[str] = None


class WebSocketProgressUpdate(BaseModel):
    """Enhanced WebSocket progress update model with detailed metrics."""

    job_id: str
    status: str
    progress: float
    message: str
    current_agent: Optional[str] = None

    # Legacy fields for backward compatibility
    tables_discovered: int = 0
    codes_generated: int = 0

    # Enhanced detailed metrics
    detailed_metrics: Optional[DetailedMetrics] = None

    timestamp: str = Field(default_factory=lambda: datetime.utcnow().isoformat())

    # Additional data for specific updates
    data: Optional[Dict[str, Any]] = None
