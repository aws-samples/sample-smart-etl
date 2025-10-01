import { useCallback, useEffect, useState } from "react";
import type { MigrationExecutions } from "../../../services/codeExecutionService";
import { codeExecutionService } from "../../../services/codeExecutionService";

interface UseExecutionDataReturn {
  executions: MigrationExecutions | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

export const useExecutionData = (
  migrationId?: string
): UseExecutionDataReturn => {
  const [executions, setExecutions] = useState<MigrationExecutions | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isInitialLoad, setIsInitialLoad] = useState(true);

  const fetchExecutions = useCallback(
    async (isRefresh = false) => {
      if (!migrationId) {
        setLoading(false);
        setError("No migration ID provided");
        return;
      }

      try {
        setError(null);
        // Only show loading spinner on initial load, not on refresh/polling
        if (!isRefresh && isInitialLoad) {
          setLoading(true);
        }

        const data = await codeExecutionService.getMigrationExecutions(
          migrationId
        );

        // DEBUG: Log execution status to see what the API is returning
        console.log("🔄 UI POLL DEBUG: Received execution data:", {
          migration_id: data.migration_id,
          total_files: data.total_files,
          overall_status: data.overall_status,
          running_count: data.running_count,
          failed_count: data.failed_count,
          completed_count: data.completed_count,
        });

        // DEBUG: Log individual execution statuses
        if (data.executions) {
          data.executions.forEach((exec, index) => {
            console.log(
              `🔄 UI DEBUG File ${index + 1}: ${exec.table_name} - Status: ${
                exec.execution_status
              } - Progress: ${exec.progress}% - Error: ${
                exec.error_message || "None"
              }`
            );
            if (exec.ai_analysis) {
              console.log(
                `🤖 UI DEBUG AI Analysis for ${exec.table_name}: ${
                  exec.ai_analysis.root_cause
                } (${(exec.ai_analysis.confidence_score * 100).toFixed(
                  0
                )}% confidence)`
              );
            }
            if (exec.failure_recommendations) {
              console.log(
                `💡 UI DEBUG Recommendations for ${exec.table_name}: ${exec.failure_recommendations.length} suggestions`
              );
            }
          });
        }

        setExecutions(data);

        if (isInitialLoad) {
          setIsInitialLoad(false);
        }
      } catch (err) {
        console.error("❌ Failed to fetch executions:", err);
        console.error("❌ Error details:", {
          message: err instanceof Error ? err.message : "Unknown error",
          status: (err as any)?.response?.status,
          data: (err as any)?.response?.data,
        });
        setError(
          err instanceof Error ? err.message : "Failed to load executions"
        );
      } finally {
        // Only clear loading state on initial load
        if (!isRefresh && isInitialLoad) {
          setLoading(false);
        }
      }
    },
    [migrationId, isInitialLoad]
  );

  const refresh = useCallback(() => {
    // Pass true to indicate this is a refresh (no loading spinner)
    fetchExecutions(true);
  }, [fetchExecutions]);

  // Initial load
  useEffect(() => {
    fetchExecutions(false);
  }, [fetchExecutions]);

  return {
    executions,
    loading,
    error,
    refresh,
  };
};
