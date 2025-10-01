FROM python:3.11-slim AS base

# Install system dependencies including curl for health checks
RUN apt-get update && apt-get install -y \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Set working directory
WORKDIR /var/task

# Install Python dependencies
COPY local-requirements.txt .
RUN pip install --no-cache-dir -r local-requirements.txt

# Copy source code
COPY . .

# Set Python path
ENV PYTHONPATH=/var/task

# Development target
FROM base AS development
EXPOSE 8004
CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8004", "--reload"]

# Production target
FROM base AS production
EXPOSE 8080
CMD ["uvicorn", "api.main:app", "--host", "0.0.0.0", "--port", "8080"]
