# Multi-stage build for optimized container size
FROM public.ecr.aws/lambda/python:3.11 AS base

# Set working directory
WORKDIR ${LAMBDA_TASK_ROOT}

# Copy requirements first for better Docker layer caching
COPY requirements.txt .

# Install Python dependencies
RUN pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY api/ ./api/

# Set the Lambda handler
CMD ["api.main.lambda_handler"]

# Production stage
FROM base AS production
# Additional production optimizations can go here

# Development stage with additional tools
FROM base AS development
# Install development dependencies
RUN pip install --no-cache-dir uvicorn[standard] watchfiles
# Override both ENTRYPOINT and CMD for local development
ENTRYPOINT []
CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8000", "--reload"]
