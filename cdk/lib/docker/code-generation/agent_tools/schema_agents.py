import logging
from shared.config import config

logger = logging.getLogger(__name__)


# Helper function to get appropriate callback handler based on configuration
def get_callback_handler():
    """Return None for default behavior if verbose output is enabled, otherwise suppress output."""
    if config.enable_agent_verbose_output:
        return None  # Use default Strands behavior (verbose)
    else:
        return None  # For now, we'll use logging suppression instead


# Note: schema_reader_agent and migration_planner_agent have been removed as they are not used in the current orchestrator flow
