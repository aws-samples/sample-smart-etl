import { useCallback, useEffect, useState } from "react";
import { S3FileInfo, ETLJobStatusResponse } from "../types/schema";
import { ExecutionInfo } from "../services/codeExecutionService";
import { Migration } from "../services/migrationService";
import loadManagerService from "../services/loadManagerService";
import { codeExecutionService } from "../services/codeExecutionService";
import { migrationService } from "../services/migrationService";

// Enhanced interfaces
interface S3File extends Omit<S3FileInfo, "lastModified"> {
  lastModified: Date;
  executionId?: string;
}

interface MigrationFile {
  file_id: string;
  migration_id: string;
  file_name: string;
  file_path: string;
  file_size: number;
  content_type: string;
  status: string;
  created_at: string;
  updated_at: string;
  owner: string;
  execution_id?: string;
}

interface LoadManagerError {
  type: "network" | "permission" | "validation" | "server" | "unknown";
  message: string;
  details?: string;
  retryable: boolean;
  timestamp: number;
}

interface UseLoadManagerDataReturn {
  // Data
  files: S3File[];
  migrationFiles: MigrationFile[];
  availableMigrations: Migration[];
  executionData: { [fileName: string]: ExecutionInfo };

  // ETL Status
  etlJobStatus: ETLJobStatusResponse | null;

  // Loading states
  loading: {
    files: boolean;
    migrations: boolean;
    etl: boolean;
  };

  // Error handling
  errors: LoadManagerError[];

  // Actions
  loadFiles: (
    inputType: "s3path" | "migrationid",
    path: string
  ) => Promise<void>;
  loadMigrations: () => Promise<void>;
  clearErrors: () => void;
  removeError: (index: number) => void;
  refresh: () => void;
}

export const useLoadManagerData = (
  inputType: "s3path" | "migrationid",
  s3Path: string,
  migrationId: string,
  etlJobId?: string,
  shouldPollETL: boolean = false
): UseLoadManagerDataReturn => {
  // Data state
  const [files, setFiles] = useState<S3File[]>([]);
  const [migrationFiles, setMigrationFiles] = useState<MigrationFile[]>([]);
  const [availableMigrations, setAvailableMigrations] = useState<Migration[]>(
    []
  );
  const [executionData, setExecutionData] = useState<{
    [fileName: string]: ExecutionInfo;
  }>({});
  const [etlJobStatus, setEtlJobStatus] = useState<ETLJobStatusResponse | null>(
    null
  );

  // Loading state
  const [loading, setLoading] = useState({
    files: false,
    migrations: false,
    etl: false,
  });

  // Error state
  const [errors, setErrors] = useState<LoadManagerError[]>([]);

  // Utility functions
  const createError = useCallback(
    (
      error: unknown,
      context: string,
      type?: LoadManagerError["type"]
    ): LoadManagerError => {
      let errorType = type || "unknown";
      let message = `Error ${context}`;
      let details = "";
      let retryable = true;

      if (error instanceof Error) {
        details = error.message;

        if (
          error.message.includes("fetch") ||
          error.message.includes("NetworkError")
        ) {
          errorType = "network";
          message = `Network error ${context}`;
        } else if (
          error.message.includes("403") ||
          error.message.includes("Forbidden")
        ) {
          errorType = "permission";
          message = `Permission denied ${context}`;
          retryable = false;
        } else if (
          error.message.includes("400") ||
          error.message.includes("Bad Request")
        ) {
          errorType = "validation";
          message = `Invalid request ${context}`;
          retryable = false;
        } else if (error.message.includes("timeout")) {
          errorType = "network";
          message = `Request timed out ${context}`;
        } else if (
          error.message.includes("500") ||
          error.message.includes("502") ||
          error.message.includes("503")
        ) {
          errorType = "server";
          message = `Server error ${context}`;
        }
      }

      return {
        type: errorType,
        message,
        details,
        retryable,
        timestamp: Date.now(),
      };
    },
    []
  );

  const addError = useCallback(
    (error: unknown, context: string, type?: LoadManagerError["type"]) => {
      const appError = createError(error, context, type);
      setErrors((prev) => [...prev, appError]);
    },
    [createError]
  );

  const clearErrors = useCallback(() => {
    setErrors([]);
  }, []);

  const removeError = useCallback((index: number) => {
    setErrors((prev) => prev.filter((_, i) => i !== index));
  }, []);

  // Retry logic with exponential backoff
  const retryWithBackoff = useCallback(
    async <T>(
      operation: () => Promise<T>,
      maxAttempts: number = 3,
      baseDelay: number = 1000
    ): Promise<T> => {
      let lastError: Error;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          return await operation();
        } catch (error) {
          lastError = error instanceof Error ? error : new Error(String(error));

          if (attempt === maxAttempts) {
            throw lastError;
          }

          const delay =
            baseDelay * Math.pow(2, attempt - 1) + Math.random() * 1000;
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }

      throw lastError!;
    },
    []
  );

  // Utility functions for data processing
  const getUniqueExecutions = useCallback(
    (
      executions: ExecutionInfo[],
      history: ExecutionInfo[] = []
    ): ExecutionInfo[] => {
      const allExecutions = [...executions, ...history];
      const uniqueMap = new Map<string, ExecutionInfo>();

      allExecutions.forEach((execution) => {
        if (execution.execution_id && !uniqueMap.has(execution.execution_id)) {
          uniqueMap.set(execution.execution_id, execution);
        }
      });

      return Array.from(uniqueMap.values());
    },
    []
  );

  const matchExecutionToFile = useCallback(
    (execution: ExecutionInfo, files: any[]): any | undefined => {
      if (!execution.file_name) return undefined;

      return files.find((file) => {
        const fileName = file.name?.split("/").pop() || file.name || "";
        const executionFileName = execution.file_name;

        const matchStrategies = [
          () => fileName === executionFileName,
          () => fileName === `${executionFileName}.csv`,
          () =>
            fileName.replace(/\.csv$/i, "") ===
            executionFileName.replace(/\.csv$/i, ""),
          () =>
            fileName.replace(/\.csv$/i, "") ===
            executionFileName.replace(/\.(py|csv)$/i, ""),
          () => fileName === executionFileName.replace(/_etl\.py$/i, ".csv"),
          () =>
            fileName.replace(/\.csv$/i, "") ===
            executionFileName.replace(/_etl\.py$/i, ""),
        ];

        return matchStrategies.some((strategy) => {
          try {
            return strategy();
          } catch {
            return false;
          }
        });
      });
    },
    []
  );

  // Main data loading functions
  const loadFiles = useCallback(
    async (type: "s3path" | "migrationid", path: string) => {
      setLoading((prev) => ({ ...prev, files: true }));

      try {
        if (type === "s3path") {
          const response = await retryWithBackoff(() =>
            loadManagerService.listS3Files(path)
          );

          const filesWithExecution: S3File[] = response.files.map((file) => ({
            name: file.name,
            size: file.size,
            lastModified: new Date(file.lastModified),
            executionId: file.executionId,
          }));

          setFiles(filesWithExecution);
          setMigrationFiles([]);
        } else {
          const [response, migrationExecutions] = await retryWithBackoff(() =>
            Promise.all([
              loadManagerService.listS3Files(`migration://${path}`),
              codeExecutionService.getMigrationExecutions(path),
            ])
          );

          const uniqueExecutions = getUniqueExecutions(
            migrationExecutions.executions,
            migrationExecutions.execution_history
          );

          const filesWithExecutions: MigrationFile[] = [];
          const executionMap: { [executionId: string]: ExecutionInfo } = {};

          uniqueExecutions.forEach((execution) => {
            if (
              execution.file_name &&
              execution.execution_id &&
              execution.execution_status === "completed"
            ) {
              const matchingFile = matchExecutionToFile(
                execution,
                response.files
              );

              if (matchingFile) {
                filesWithExecutions.push({
                  file_id: execution.execution_id,
                  migration_id: path,
                  file_name:
                    matchingFile.name.split("/").pop() || matchingFile.name,
                  file_path: `${path}/processed/${
                    matchingFile.name.split("/").pop() || matchingFile.name
                  }`,
                  file_size: matchingFile.size,
                  content_type: "text/csv",
                  status: "completed",
                  created_at: matchingFile.lastModified,
                  updated_at: matchingFile.lastModified,
                  owner: "system",
                  execution_id: execution.execution_id,
                });
              }
              executionMap[execution.execution_id] = execution;
            }
          });

          setMigrationFiles(filesWithExecutions);
          setFiles([]);
          setExecutionData(executionMap);
        }
      } catch (error) {
        addError(
          error,
          `loading ${type === "s3path" ? "S3" : "migration"} files`
        );
      } finally {
        setLoading((prev) => ({ ...prev, files: false }));
      }
    },
    [retryWithBackoff, addError, getUniqueExecutions, matchExecutionToFile]
  );

  const loadMigrations = useCallback(async () => {
    setLoading((prev) => ({ ...prev, migrations: true }));

    try {
      const [migrationsData, schemasData] = await retryWithBackoff(() =>
        Promise.all([
          migrationService.getMigrations(),
          migrationService.getSchemas(),
        ])
      );

      const migrationsWithSchemaNames = migrationsData.map((migration) => ({
        ...migration,
        schema_name:
          schemasData.find((schema) => schema.schema_id === migration.schema_id)
            ?.name || "Unknown Schema",
      }));

      setAvailableMigrations(migrationsWithSchemaNames);
    } catch (error) {
      addError(error, "loading available migrations");
    } finally {
      setLoading((prev) => ({ ...prev, migrations: false }));
    }
  }, [retryWithBackoff, addError]);

  // ETL job status polling
  const pollETLStatus = useCallback(async (jobId: string) => {
    try {
      const status = await loadManagerService.getETLJobStatus(jobId);
      setEtlJobStatus(status);

      // Stop polling if job is complete
      if (status.status !== "RUNNING") {
        setLoading((prev) => ({ ...prev, etl: false }));
      }
    } catch (error) {
      // Don't add errors for polling failures, just log them
      console.warn("ETL polling error:", error);
    }
  }, []);

  // Auto-load migrations when input type changes
  useEffect(() => {
    if (inputType === "migrationid") {
      loadMigrations();
    }
  }, [inputType, loadMigrations]);

  // ETL job polling effect
  useEffect(() => {
    if (!etlJobId || !shouldPollETL) return;

    // Start polling immediately, then continue based on job status
    const startPolling = () => {
      pollETLStatus(etlJobId);

      const interval = setInterval(() => {
        pollETLStatus(etlJobId);
      }, 1500); // Poll every 1.5 seconds for more responsive updates

      return interval;
    };

    const interval = startPolling();

    return () => clearInterval(interval);
  }, [etlJobId, shouldPollETL, pollETLStatus]);

  // Separate effect to stop polling when job is complete
  useEffect(() => {
    if (!etlJobStatus || !shouldPollETL) return;

    const isJobComplete = etlJobStatus.status !== "RUNNING";
    if (isJobComplete) {
      console.log(`✅ Load completed with status: ${etlJobStatus.status}`);
      // Don't stop polling immediately, let the user see the final status
      setTimeout(() => {
        setLoading((prev) => ({ ...prev, etl: false }));
      }, 5000); // Show final status for 5 seconds
    }
  }, [etlJobStatus?.status, shouldPollETL]);

  const refresh = useCallback(() => {
    const path = inputType === "s3path" ? s3Path : migrationId;
    if (path) {
      loadFiles(inputType, path);
    }
  }, [inputType, s3Path, migrationId, loadFiles]);

  return {
    files,
    migrationFiles,
    availableMigrations,
    executionData,
    etlJobStatus,
    loading,
    errors,
    loadFiles,
    loadMigrations,
    clearErrors,
    removeError,
    refresh,
  };
};
