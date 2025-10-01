import { useCallback, useState } from "react";
import type { ExecutionInfo } from "../../../services/codeExecutionService";
import { codeExecutionService } from "../../../services/codeExecutionService";

interface UseExecutionActionsReturn {
  executeItem: (migrationId: string, execution: ExecutionInfo) => Promise<void>;
  retryItem: (executionId: string) => Promise<void>;
  cancelItem: (executionId: string) => Promise<void>;
  executingItems: Set<string>;
}

export const useExecutionActions = (): UseExecutionActionsReturn => {
  const [executingItems, setExecutingItems] = useState<Set<string>>(new Set());

  const executeItem = useCallback(
    async (migrationId: string, execution: ExecutionInfo) => {
      const key = execution.table_name;

      // Prevent duplicate executions
      if (executingItems.has(key)) {
        console.warn(`Execution already in progress for ${key}`);
        return;
      }

      try {
        setExecutingItems((prev) => new Set(prev).add(key));

        console.log(`🚀 Starting execution for ${execution.table_name}...`);

        await codeExecutionService.startExecution({
          migration_id: migrationId,
          table_name: execution.table_name,
          file_name: execution.file_name,
          resource_config: {
            memory_mb: 2048,
            cpu_cores: 1,
            timeout_seconds: 1800,
          },
        });

        console.log(
          `✅ Successfully started execution for ${execution.table_name}`
        );

        // Trigger immediate data refresh to show updated status
        // The parent component will handle the refresh via the polling mechanism
      } catch (error) {
        console.error(`❌ Failed to execute ${execution.table_name}:`, error);
        throw error;
      } finally {
        // Keep in executing set for a bit longer to ensure polling picks up the new execution
        setTimeout(() => {
          setExecutingItems((prev) => {
            const newSet = new Set(prev);
            newSet.delete(key);
            return newSet;
          });
        }, 5000); // Increased from 2000 to 5000 to ensure polling catches the execution
      }
    },
    [executingItems]
  );

  const retryItem = useCallback(async (executionId: string) => {
    if (!executionId) {
      console.warn("Cannot retry: execution_id is undefined");
      return;
    }

    try {
      setExecutingItems((prev) => new Set(prev).add(executionId));

      await codeExecutionService.retryExecution(executionId);
      console.log(`Successfully retried execution ${executionId}`);
    } catch (error) {
      console.error(`Failed to retry execution ${executionId}:`, error);
      throw error;
    } finally {
      // Remove from executing set after a delay
      setTimeout(() => {
        setExecutingItems((prev) => {
          const newSet = new Set(prev);
          newSet.delete(executionId);
          return newSet;
        });
      }, 2000);
    }
  }, []);

  const cancelItem = useCallback(async (executionId: string) => {
    if (!executionId) {
      console.warn("Cannot cancel: execution_id is undefined");
      return;
    }

    try {
      setExecutingItems((prev) => new Set(prev).add(executionId));

      await codeExecutionService.cancelExecution(executionId);
      console.log(`Successfully cancelled execution ${executionId}`);
    } catch (error) {
      console.error(`Failed to cancel execution ${executionId}:`, error);
      throw error;
    } finally {
      // Remove from executing set after a delay
      setTimeout(() => {
        setExecutingItems((prev) => {
          const newSet = new Set(prev);
          newSet.delete(executionId);
          return newSet;
        });
      }, 1000); // Shorter delay for cancel
    }
  }, []);

  return {
    executeItem,
    retryItem,
    cancelItem,
    executingItems,
  };
};
