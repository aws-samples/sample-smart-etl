FROM localstack/localstack:latest

# Install jq for JSON processing
USER root
RUN apt-get update && apt-get install -y jq && rm -rf /var/lib/apt/lists/*

# Switch back to localstack user
USER localstack

# Copy any additional scripts or configuration if needed
# The init script will be mounted as a volume from docker-compose.yml
