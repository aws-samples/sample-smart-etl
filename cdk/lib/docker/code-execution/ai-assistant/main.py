import logging
import boto3
from datetime import datetime
from typing import Dict, Any, List
from decimal import Decimal
from fastapi import FastAPI, HTTPException
from contextlib import asynccontextmanager

from shared.config import config
from shared.models import (
    FailureAnalysisRequest,
    FailureAnalysisResponse,
    OptimizationSuggestion,
    ResourceConfig,
)

# Configure logging
logging.basicConfig(
    level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s"
)

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager."""
    logger.info("🚀 Starting Execution AI Assistant Service")
    yield
    logger.info("👋 Shutting down Execution AI Assistant Service")


# Create FastAPI app
app = FastAPI(
    title="Execution AI Assistant",
    description="AI service for execution failure analysis and optimization",
    version="1.0.0",
    lifespan=lifespan,
)

# Initialize AWS clients
dynamodb = boto3.resource("dynamodb", **config.get_dynamodb_config())
execution_table = dynamodb.Table(config.execution_table)


def analyze_memory_error(
    error_message: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Analyze memory-related execution errors."""

    estimated_rows = execution_context.get("estimated_rows", 0)
    input_file_size = execution_context.get("input_file_size", 0)
    current_memory = execution_context.get("resource_config", {}).get("memory_mb", 4096)

    # Calculate recommended memory based on data size
    if input_file_size > 0:
        # Rule of thumb: pandas needs ~5x file size in memory for complex operations
        recommended_memory = max(8192, int((input_file_size * 5) / (1024 * 1024)))
    elif estimated_rows > 0:
        # Estimate based on row count (assume ~500 bytes per row average)
        estimated_size = estimated_rows * 500
        recommended_memory = max(8192, int((estimated_size * 5) / (1024 * 1024)))
    else:
        recommended_memory = current_memory * 2

    # Cap at reasonable limits
    recommended_memory = min(recommended_memory, 32768)

    root_cause = "Memory exhaustion during pandas DataFrame operations"

    recommendations = [
        f"Increase memory allocation from {current_memory}MB to {recommended_memory}MB",
        "Consider chunked processing for large datasets",
        "Optimize data types (use categorical for string columns, int32 instead of int64)",
        "Use pandas.read_csv() with chunksize parameter for very large files",
        "Free intermediate DataFrames explicitly with del statement",
    ]

    suggested_fixes = [
        f"Update resource_config.memory_mb to {recommended_memory}",
        "Add chunked processing logic to the generated code",
        "Implement data type optimization in the ETL code",
        "Add garbage collection calls at strategic points",
    ]

    retry_strategy = {
        "increase_memory": True,
        "suggested_memory_mb": recommended_memory,
        "enable_chunking": input_file_size > 100 * 1024 * 1024,  # > 100MB
        "chunk_size": max(1000, min(10000, estimated_rows // 10))
        if estimated_rows > 0
        else 5000,
    }

    resource_adjustments = ResourceConfig(
        memory_mb=recommended_memory,
        cpu_cores=execution_context.get("resource_config", {}).get("cpu_cores", 2),
        timeout_seconds=execution_context.get("resource_config", {}).get(
            "timeout_seconds", 1800
        )
        + 600,  # Add 10 minutes
    )

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=resource_adjustments,
        confidence_score=0.85,
    )


def analyze_timeout_error(
    error_message: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Analyze timeout-related execution errors."""

    timeout_seconds = execution_context.get("timeout_seconds", 1800)
    estimated_rows = execution_context.get("estimated_rows", 0)
    input_file_size = execution_context.get("input_file_size", 0)

    # Calculate recommended timeout based on data size
    if estimated_rows > 1000000:  # > 1M rows
        recommended_timeout = 3600  # 1 hour
    elif estimated_rows > 500000:  # > 500K rows
        recommended_timeout = 2700  # 45 minutes
    elif input_file_size > 100 * 1024 * 1024:  # > 100MB
        recommended_timeout = 2400  # 40 minutes
    else:
        recommended_timeout = timeout_seconds + 900  # Add 15 minutes

    root_cause = f"Execution exceeded timeout limit of {timeout_seconds} seconds"

    recommendations = [
        f"Increase timeout from {timeout_seconds}s to {recommended_timeout}s",
        "Optimize the generated pandas code for better performance",
        "Consider parallel processing for large datasets",
        "Add progress indicators to track processing speed",
        "Implement checkpointing for very long operations",
    ]

    suggested_fixes = [
        f"Update resource_config.timeout_seconds to {recommended_timeout}",
        "Add vectorized operations instead of row-by-row processing",
        "Use pandas built-in functions instead of custom loops",
        "Optimize data loading with appropriate dtypes",
        "Consider using Dask for out-of-core processing",
    ]

    retry_strategy = {
        "increase_timeout": True,
        "suggested_timeout_seconds": recommended_timeout,
        "optimize_code": True,
        "enable_parallel_processing": estimated_rows > 100000,
    }

    resource_adjustments = ResourceConfig(
        memory_mb=execution_context.get("resource_config", {}).get("memory_mb", 4096),
        cpu_cores=min(
            4, execution_context.get("resource_config", {}).get("cpu_cores", 2) + 1
        ),
        timeout_seconds=recommended_timeout,
    )

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=resource_adjustments,
        confidence_score=0.90,
    )


def analyze_syntax_error(
    error_message: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Analyze syntax or import-related errors in generated code."""

    root_cause = "Generated code contains syntax errors or missing imports"

    recommendations = [
        "Review the generated code for syntax issues",
        "Check if all required libraries are installed",
        "Verify that the code generation process completed successfully",
        "Ensure the Python environment has all necessary packages",
        "Check for indentation and formatting issues",
    ]

    suggested_fixes = [
        "Re-generate the ETL code with updated templates",
        "Add missing import statements (pandas, numpy, awswrangler)",
        "Fix indentation and syntax errors manually",
        "Validate the generated code before execution",
        "Update the code generation templates to avoid this issue",
    ]

    retry_strategy = {
        "regenerate_code": True,
        "validate_syntax": True,
        "manual_review_needed": True,
    }

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=None,
        confidence_score=0.75,
    )


def analyze_data_error(
    error_message: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Analyze data-related errors (missing files, format issues, etc.)."""

    input_path = execution_context.get("input_path", "")

    root_cause = (
        "Data-related error: file not found, format issues, or data quality problems"
    )

    recommendations = [
        "Verify that the input file exists and is accessible",
        "Check the file format and encoding",
        "Validate data quality and handle missing values",
        "Ensure proper column names and data types",
        "Add error handling for malformed data",
    ]

    suggested_fixes = [
        f"Verify input file exists at: {input_path}",
        "Add data validation steps before processing",
        "Handle missing values and data type conversions",
        "Use try-catch blocks for robust error handling",
        "Add data preview and validation logic",
    ]

    retry_strategy = {
        "validate_input": True,
        "add_error_handling": True,
        "data_quality_check": True,
    }

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=None,
        confidence_score=0.70,
    )


def analyze_argument_error(
    error_message: str, error_logs: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Analyze argument count mismatch or usage errors."""

    return_code = execution_context.get("return_code", 0)

    # Extract expected arguments from usage message
    import re

    usage_match = re.search(r"Usage:.*?python.*?\.py\s+(.+)", error_logs, re.IGNORECASE)
    expected_args = ""
    if usage_match:
        expected_args = usage_match.group(1).strip()

    # Count expected vs provided arguments
    expected_count = len(expected_args.split()) if expected_args else 0

    root_cause = f"Script argument mismatch (return code {return_code})"

    recommendations = [
        f"Script expects: {expected_args}"
        if expected_args
        else "Check script usage requirements",
        "Verify the script was generated correctly for 2-argument pattern",
        "Ensure executor provides correct number of arguments",
        "Check if script needs regeneration with simpler template",
    ]

    suggested_fixes = [
        "Regenerate the ETL script with 2-argument template (input_path, output_path)",
        "Update script to use standard argument pattern: sys.argv[1], sys.argv[2]",
        "Verify executor passes exactly 2 arguments: input and output paths",
        "Remove multi-table logic from generated scripts",
    ]

    retry_strategy = {
        "regenerate_code": True,
        "use_simple_template": True,
        "validate_arguments": True,
        "fix_argument_pattern": True,
    }

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=None,
        confidence_score=0.95,
    )


def analyze_permission_error(
    error_message: str, error_logs: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Analyze AWS permissions or access-related errors."""

    root_cause = "AWS permissions or access denied error"

    recommendations = [
        "Check AWS credentials and permissions",
        "Verify S3 bucket access permissions for input/output paths",
        "Ensure ECS task role has required permissions",
        "Check if files exist at specified S3 paths",
        "Verify AWS region configuration",
    ]

    suggested_fixes = [
        "Grant s3:GetObject permission for input bucket/path",
        "Grant s3:PutObject permission for output bucket/path",
        "Check ECS task role policy attachments",
        "Verify correct AWS region in environment variables",
        "Test S3 access with AWS CLI to confirm permissions",
    ]

    retry_strategy = {
        "check_permissions": True,
        "verify_paths": True,
        "test_credentials": True,
    }

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=None,
        confidence_score=0.80,
    )


def analyze_generic_error(
    error_message: str, error_logs: str, execution_context: Dict[str, Any]
) -> FailureAnalysisResponse:
    """Generic error analysis for unknown issues."""

    root_cause = f"Execution failed: {error_message[:200]}..."

    recommendations = [
        "Review the full error logs for specific details",
        "Check system resources and environment configuration",
        "Verify that all dependencies are properly installed",
        "Consider increasing resource limits if needed",
        "Contact support if the issue persists",
    ]

    suggested_fixes = [
        "Review the complete error message and stack trace",
        "Check for environment-specific issues",
        "Verify pandas and numpy versions compatibility",
        "Ensure AWS credentials and permissions are correct",
        "Try with a smaller dataset first to isolate the issue",
    ]

    retry_strategy = {
        "manual_review_needed": True,
        "check_environment": True,
        "reduce_dataset_size": True,
    }

    return FailureAnalysisResponse(
        execution_id=execution_context.get("execution_id", ""),
        root_cause=root_cause,
        recommendations=recommendations,
        suggested_fixes=suggested_fixes,
        retry_strategy=retry_strategy,
        resource_adjustments=None,
        confidence_score=0.50,
    )


@app.post("/analyze-failure", response_model=FailureAnalysisResponse)
async def analyze_execution_failure(request: FailureAnalysisRequest):
    """Analyze execution failure and provide recommendations."""

    try:
        logger.info(f"🔍 Analyzing failure for execution {request.execution_id}")
        logger.info(f"📋 Error message: {request.error_message[:200]}...")

        # Get comprehensive error information
        error_message = request.error_message.lower() if request.error_message else ""
        error_logs = request.error_logs or ""
        execution_context = request.execution_context or {}
        execution_context["execution_id"] = request.execution_id

        # Log full error information for debugging
        logger.info(f"🔍 Full error_logs length: {len(error_logs)}")
        logger.info(
            f"🔍 Return code: {execution_context.get('return_code', 'unknown')}"
        )
        if error_logs:
            logger.info(f"🔍 Error logs preview: {error_logs[:300]}...")

        # Combine error_message and error_logs for comprehensive analysis
        full_error_text = f"{error_message} {error_logs}".lower()

        # ENHANCED: Check for argument/usage errors first (most common issue)
        if (
            "usage:" in full_error_text
            or "usage :" in full_error_text
            or "len(sys.argv)" in full_error_text
            or "sys.argv" in error_logs
        ):
            analysis = analyze_argument_error(
                request.error_message, error_logs, execution_context
            )

        # Memory errors
        elif any(
            keyword in full_error_text
            for keyword in ["memory", "memoryerror", "out of memory", "killed"]
        ):
            analysis = analyze_memory_error(request.error_message, execution_context)

        # Timeout errors
        elif any(
            keyword in full_error_text
            for keyword in ["timeout", "timed out", "time limit"]
        ):
            analysis = analyze_timeout_error(request.error_message, execution_context)

        # Syntax/import errors
        elif any(
            keyword in full_error_text
            for keyword in [
                "syntaxerror",
                "indentationerror",
                "importerror",
                "modulenotfounderror",
            ]
        ):
            analysis = analyze_syntax_error(request.error_message, execution_context)

        # File/data errors
        elif any(
            keyword in full_error_text
            for keyword in [
                "file not found",
                "no such file",
                "filenotfounderror",
                "parsererror",
            ]
        ):
            analysis = analyze_data_error(request.error_message, execution_context)

        # Permission errors
        elif any(
            keyword in full_error_text
            for keyword in [
                "permission denied",
                "access denied",
                "forbidden",
                "credentials",
            ]
        ):
            analysis = analyze_permission_error(
                request.error_message, error_logs, execution_context
            )

        # Generic analysis with enhanced context
        else:
            analysis = analyze_generic_error(
                request.error_message, error_logs, execution_context
            )

        # Store analysis results in DynamoDB
        try:
            execution_table.update_item(
                Key={"execution_id": request.execution_id},
                UpdateExpression="SET ai_analysis = :analysis, failure_recommendations = :recommendations",
                ExpressionAttributeValues={
                    ":analysis": {
                        "root_cause": analysis.root_cause,
                        "confidence_score": Decimal(
                            str(analysis.confidence_score)
                        ),  # Convert float to Decimal for DynamoDB
                        "retry_strategy": analysis.retry_strategy,
                        "analyzed_at": datetime.utcnow().isoformat(),
                    },
                    ":recommendations": analysis.recommendations,
                },
            )

            logger.info(
                f"💾 Stored AI analysis results for execution {request.execution_id}"
            )

        except Exception as e:
            logger.warning(f"⚠️ Failed to store analysis results: {str(e)}")

        logger.info(
            f"📊 Analysis complete for execution {request.execution_id} - confidence: {analysis.confidence_score:.2f}"
        )

        return analysis

    except Exception as e:
        logger.error(f"❌ Error analyzing failure: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/suggestions/{execution_id}")
async def get_optimization_suggestions(
    execution_id: str,
) -> List[OptimizationSuggestion]:
    """Get optimization suggestions for an execution."""

    try:
        # Get execution record
        response = execution_table.get_item(Key={"execution_id": execution_id})

        if "Item" not in response:
            raise HTTPException(status_code=404, detail="Execution not found")

        execution_record = response["Item"]
        suggestions = []

        # Analyze execution metrics for optimization opportunities
        rows_processed = execution_record.get("rows_processed", 0)
        execution_time = execution_record.get("execution_time_seconds", 0)
        memory_mb = execution_record.get("memory_mb", 4096)
        input_file_size = execution_record.get("input_file_size", 0)

        # Memory optimization suggestions
        if execution_time > 300 and rows_processed > 0:  # > 5 minutes
            throughput = rows_processed / execution_time
            if throughput < 1000:  # < 1000 rows/second
                suggestions.append(
                    OptimizationSuggestion(
                        execution_id=execution_id,
                        suggestion_type="code",
                        description="Low processing throughput detected",
                        implementation="Optimize pandas operations: use vectorized operations instead of loops, optimize data types, and eliminate unnecessary intermediate DataFrames",
                        expected_improvement="2-5x faster processing speed",
                        confidence=0.8,
                        priority=4,
                    )
                )

        # Memory usage optimization
        if memory_mb > 8192 and input_file_size > 0:
            memory_efficiency = input_file_size / (memory_mb * 1024 * 1024)
            if memory_efficiency < 0.2:  # Using >5x memory than file size
                suggestions.append(
                    OptimizationSuggestion(
                        execution_id=execution_id,
                        suggestion_type="memory",
                        description="High memory usage relative to data size",
                        implementation="Implement chunked processing, optimize data types (use category for strings, int32 instead of int64), and process data in batches",
                        expected_improvement="50-70% memory reduction",
                        confidence=0.7,
                        priority=3,
                    )
                )

        # Data size optimization
        if input_file_size > 100 * 1024 * 1024:  # > 100MB
            suggestions.append(
                OptimizationSuggestion(
                    execution_id=execution_id,
                    suggestion_type="data",
                    description="Large dataset processing optimization",
                    implementation="Consider using Parquet format for better compression and faster I/O, implement columnar operations, and use appropriate data types",
                    expected_improvement="30-50% faster I/O operations",
                    confidence=0.6,
                    priority=2,
                )
            )

        # Resource utilization
        cpu_cores = execution_record.get("cpu_cores", 2)
        if execution_time > 600 and cpu_cores < 4:  # > 10 minutes with low CPU
            suggestions.append(
                OptimizationSuggestion(
                    execution_id=execution_id,
                    suggestion_type="cpu",
                    description="Long execution time with available CPU headroom",
                    implementation="Increase CPU allocation and implement parallel processing where possible (e.g., parallel apply operations)",
                    expected_improvement="20-40% faster execution",
                    confidence=0.65,
                    priority=3,
                )
            )

        if not suggestions:
            suggestions.append(
                OptimizationSuggestion(
                    execution_id=execution_id,
                    suggestion_type="general",
                    description="Execution appears to be well-optimized",
                    implementation="Monitor performance over time and consider further optimizations as data volume grows",
                    expected_improvement="Maintain current performance levels",
                    confidence=0.5,
                    priority=1,
                )
            )

        logger.info(
            f"💡 Generated {len(suggestions)} optimization suggestions for execution {execution_id}"
        )

        return suggestions

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"❌ Error getting optimization suggestions: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health_check():
    """Health check endpoint."""
    return {
        "status": "healthy",
        "service": "Execution AI Assistant",
        "version": "1.0.0",
        "features": [
            "Failure analysis",
            "Memory optimization",
            "Timeout analysis",
            "Performance suggestions",
            "Retry strategies",
            "Resource optimization",
        ],
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "ai-assistant.main:app",
        host="0.0.0.0",
        port=config.ai_assistant_port,
        reload=False,
        log_level="info",
    )
