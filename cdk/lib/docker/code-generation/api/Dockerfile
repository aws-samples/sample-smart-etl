# API Dockerfile for Agents as Tools ETL code generation
FROM python:3.11-slim

# Install system dependencies including curl for health checks
RUN apt-get update && apt-get install -y curl && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /app

# Copy requirements and install dependencies
COPY api/requirements.txt ./api/requirements.txt
RUN pip install --no-cache-dir -r api/requirements.txt

# Copy all source code
COPY . .

# Set Python path to include the app directory
ENV PYTHONPATH=/app

# Create a non-root user to run the application
RUN useradd -m appuser
USER appuser

# Expose port
EXPOSE 8006

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD curl -f http://localhost:8006/health || exit 1

# Run the API service
CMD ["python", "api/main.py"]
