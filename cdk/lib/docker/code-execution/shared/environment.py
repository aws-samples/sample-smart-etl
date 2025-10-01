import os
import logging
from typing import Dict, Any
from enum import Enum

logger = logging.getLogger(__name__)


class Environment(str, Enum):
    """Environment enumeration."""

    LOCAL = "local"
    DEVELOPMENT = "development"
    STAGING = "staging"
    PRODUCTION = "production"


class DeploymentContext(str, Enum):
    """Deployment context enumeration."""

    LOCAL_HOST = "local_host"      # Running on developer machine
    LOCAL_DOCKER = "local_docker"  # Docker Compose local development  
    AWS_ECS = "aws_ecs"           # AWS ECS/Fargate production


class EnvironmentConfig:
    """Centralized environment configuration."""

    def __init__(self):
        self.environment = Environment(os.getenv("ENVIRONMENT", "production").lower())

        # Environment flags
        self.is_local = self.environment == Environment.LOCAL
        self.is_development = self.environment == Environment.DEVELOPMENT
        self.is_staging = self.environment == Environment.STAGING
        self.is_production = self.environment == Environment.PRODUCTION
        
        # Deployment context detection
        self.deployment_context = self._detect_deployment_context()

        # AWS Configuration
        self.aws_region = os.getenv(
            "AWS_DEFAULT_REGION", os.getenv("AWS_REGION", "us-east-1")
        )
        self.aws_access_key_id = os.getenv("AWS_ACCESS_KEY_ID")
        self.aws_secret_access_key = os.getenv("AWS_SECRET_ACCESS_KEY")
        self.aws_session_token = os.getenv("AWS_SESSION_TOKEN")

        # LocalStack configuration (only for local environment)
        self.use_localstack = (
            self.is_local and os.getenv("USE_LOCALSTACK", "true").lower() == "true"
        )
        self.localstack_endpoint = self._get_localstack_endpoint()

        logger.info(f"Environment initialized: {self.environment.value}")
        logger.info(f"Deployment context: {self.deployment_context.value}")
        if self.is_local:
            logger.info(f"LocalStack enabled: {self.use_localstack}")
            logger.info(f"LocalStack endpoint: {self.localstack_endpoint}")
    
    def _detect_deployment_context(self) -> DeploymentContext:
        """Detect deployment context: local host, local Docker, or AWS ECS."""
        
        # If not local environment, assume AWS ECS
        if not self.is_local:
            return DeploymentContext.AWS_ECS
        
        # Local environment - check if in Docker container
        if not self._is_docker_container():
            return DeploymentContext.LOCAL_HOST
        
        # We're in a container in local environment - check if it's Docker Compose
        if self._is_docker_compose_environment():
            return DeploymentContext.LOCAL_DOCKER
        else:
            # Fallback to local host for unknown container scenarios
            return DeploymentContext.LOCAL_HOST
    
    def _is_docker_container(self) -> bool:
        """Detect if running inside a Docker container."""
        try:
            # Check for .dockerenv file (most reliable method)
            if os.path.exists('/.dockerenv'):
                return True
            
            # Check cgroup for docker (fallback method)
            with open('/proc/1/cgroup', 'r') as f:
                content = f.read()
                return 'docker' in content or 'containerd' in content
        except Exception:
            # If we can't detect, assume not in container
            return False
    
    def _is_docker_compose_environment(self) -> bool:
        """Detect if running in Docker Compose environment."""
        try:
            # Check for Docker Compose specific environment variables
            if os.getenv('COMPOSE_PROJECT_NAME'):
                return True
            
            # Check for common Docker Compose network patterns
            if os.getenv('DOCKER_COMPOSE_PROJECT'):
                return True
                
            # Check if we can resolve expected service names (LocalStack)
            # This is a heuristic - if we're in Docker Compose, LocalStack should be resolvable
            import socket
            try:
                socket.gethostbyname('localstack')
                return True
            except socket.gaierror:
                pass
                
            return False
        except Exception:
            return False
    
    def _get_localstack_endpoint(self) -> str:
        """Get the appropriate LocalStack endpoint based on deployment context."""
        if not self.is_local:
            return None
            
        # Allow explicit override via environment variable
        explicit_endpoint = os.getenv("AWS_ENDPOINT_URL")
        if explicit_endpoint:
            return explicit_endpoint
        
        # Auto-detect based on deployment context
        if self.deployment_context == DeploymentContext.LOCAL_DOCKER:
            # Docker Compose: use service name
            return "http://localstack:4566"
        else:
            # Local host or unknown: use localhost
            return "http://localhost:4566"

    def get_aws_config(self) -> Dict[str, Any]:
        """Get AWS client configuration based on environment."""
        config = {"region_name": self.aws_region}

        # Only use LocalStack endpoint in local environment
        if self.use_localstack and self.localstack_endpoint:
            config["endpoint_url"] = self.localstack_endpoint

        return config

    def get_service_url(
        self, service_name: str, default_port: int, local_host: str = "localhost"
    ) -> str:
        """Get service URL based on deployment context."""
        env_var = f"{service_name.upper().replace('-', '_')}_ENDPOINT"

        if self.deployment_context == DeploymentContext.LOCAL_DOCKER:
            # Docker Compose: use Docker service names
            return f"http://{service_name}:{default_port}"
        elif self.deployment_context == DeploymentContext.LOCAL_HOST:
            # Local host development: use localhost
            return f"http://{local_host}:{default_port}"
        else:  # AWS_ECS
            # Production: use environment variable or service discovery
            return os.getenv(env_var, f"http://{service_name}:{default_port}")

    def should_log_debug(self) -> bool:
        """Determine if debug logging should be enabled."""
        return not self.is_production

    def get_log_level(self) -> str:
        """Get appropriate log level for environment."""
        if self.is_production:
            return os.getenv("LOG_LEVEL", "INFO")
        else:
            return os.getenv("LOG_LEVEL", "DEBUG")


class ServiceRegistry:
    """Service discovery and URL management."""

    def __init__(self, env_config: EnvironmentConfig):
        self.env = env_config

    @property
    def executor_url(self) -> str:
        """Get pandas executor service URL."""
        return self.env.get_service_url("executor", 8011)

    @property
    def ai_assistant_url(self) -> str:
        """Get AI assistant service URL."""
        return self.env.get_service_url("ai-assistant", 8012)

    @property
    def execution_api_url(self) -> str:
        """Get execution API URL."""
        return self.env.get_service_url("code-execution-api", 8007)

    @property
    def code_generation_api_url(self) -> str:
        """Get code generation API URL."""
        return self.env.get_service_url("agents-tools-api", 8006)

    def get_s3_presigned_url_host_fix(self, url: str) -> str:
        """Fix S3 presigned URLs for local development."""
        if not self.env.is_local:
            return url

        # Only fix LocalStack URLs for browser access in local environment
        if "localstack:4566" in url:
            return url.replace("localstack:4566", "localhost:4566")
        elif "://localstack:" in url:
            return url.replace("://localstack:", "://localhost:")

        return url


class LoggingStrategy:
    """Environment-appropriate logging strategy."""

    def __init__(self, env_config: EnvironmentConfig, service_name: str):
        self.env = env_config
        self.service_name = service_name
        self.logger = logging.getLogger(service_name)

        # Configure logging level based on environment
        level = getattr(logging, env_config.get_log_level())
        self.logger.setLevel(level)

    def log_execution_start(
        self, execution_id: str, table_name: str, migration_id: str = None
    ):
        """Log execution start with appropriate level of detail."""
        if self.env.is_production:
            self.logger.info(f"Execution started: {execution_id} table={table_name}")
        else:
            self.logger.info(
                f"🚀 Execution started: {execution_id} ({table_name}) migration={migration_id}"
            )

    def log_execution_complete(
        self,
        execution_id: str,
        table_name: str,
        rows_processed: int,
        execution_time: int,
    ):
        """Log execution completion."""
        if self.env.is_production:
            self.logger.info(
                f"Execution completed: {execution_id} rows={rows_processed:,} time={execution_time}s"
            )
        else:
            self.logger.info(
                f"✅ Execution completed: {execution_id} ({table_name}) - {rows_processed:,} rows in {execution_time}s"
            )

    def log_execution_failed(self, execution_id: str, table_name: str, error: str):
        """Log execution failure."""
        if self.env.is_production:
            self.logger.error(f"Execution failed: {execution_id} error={error}")
        else:
            self.logger.error(
                f"❌ Execution failed: {execution_id} ({table_name}) - {error}"
            )

    def log_status_update(self, execution_id: str, status: str, progress: float = None):
        """Log status updates with environment-appropriate detail."""
        if self.env.is_production:
            msg = f"Status update: {execution_id} status={status}"
            if progress is not None:
                msg += f" progress={progress}%"
            self.logger.info(msg)
        else:
            progress_str = f" ({progress}%)" if progress is not None else ""
            self.logger.info(f"📊 Status: {execution_id} -> {status}{progress_str}")

    def log_service_ready(self, port: int):
        """Log service startup."""
        if self.env.is_production:
            self.logger.info(f"{self.service_name} ready on port {port}")
        else:
            self.logger.info(f"🚀 {self.service_name} ready on port {port}")

    def log_warning(self, message: str, execution_id: str = None):
        """Log warnings with context."""
        if execution_id:
            self.logger.warning(f"Warning {execution_id}: {message}")
        else:
            self.logger.warning(f"Warning: {message}")

    def log_error(
        self, message: str, execution_id: str = None, error: Exception = None
    ):
        """Log errors with appropriate detail."""
        if execution_id:
            msg = f"Error {execution_id}: {message}"
        else:
            msg = f"Error: {message}"

        if error and not self.env.is_production:
            msg += f" ({type(error).__name__}: {str(error)})"

        self.logger.error(msg)

    def debug(self, message: str, execution_id: str = None):
        """Log debug messages only in non-production environments."""
        if not self.env.is_production:
            if execution_id:
                self.logger.debug(f"Debug {execution_id}: {message}")
            else:
                self.logger.debug(f"Debug: {message}")


# Global instances
env_config = EnvironmentConfig()
service_registry = ServiceRegistry(env_config)
