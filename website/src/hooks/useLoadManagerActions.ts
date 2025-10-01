import { useCallback, useState } from "react";
import loadManagerService from "../services/loadManagerService";
import { ETLJobStatusResponse } from "../types/schema";

/**
 * Hook for managing Load Manager actions including file downloads and ETL job triggers.
 * Database configuration is handled automatically via backend environment variables.
 */
interface UseLoadManagerActionsReturn {
  // Download operations
  downloadFile: (
    sourcePath: string,
    fileName: string,
    executionId?: string
  ) => Promise<void>;
  downloadingFiles: Set<string>;

  // ETL operations - database configuration is handled automatically by the backend
  triggerETLJob: (
    sourcePath: string,
    selectedFiles: string[],
    useDatabase: boolean
  ) => Promise<ETLJobStatusResponse>;
  etlJobInProgress: boolean;

  // Error handling
  lastError: string | null;
  clearError: () => void;
}

export const useLoadManagerActions = (): UseLoadManagerActionsReturn => {
  const [downloadingFiles, setDownloadingFiles] = useState<Set<string>>(
    new Set()
  );
  const [etlJobInProgress, setEtlJobInProgress] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);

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

  const clearError = useCallback(() => {
    setLastError(null);
  }, []);

  // File download with retry logic and proper cleanup
  const downloadFile = useCallback(
    async (sourcePath: string, fileName: string, executionId?: string) => {
      setDownloadingFiles((prev) => new Set(prev).add(fileName));
      setLastError(null);

      try {
        const response = await retryWithBackoff(
          () =>
            loadManagerService.getFileDownloadUrl(
              sourcePath,
              fileName,
              executionId
            ),
          3,
          1000
        );

        if (!response.downloadUrl) {
          throw new Error("Download URL not found in response");
        }

        // Create a temporary link for download with proper security attributes
        const link = document.createElement("a");
        link.href = response.downloadUrl;
        link.download = fileName;
        link.target = "_blank";
        link.rel = "noopener noreferrer";

        // Add to DOM, click, and remove
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);

        console.log(
          `✅ Successfully initiated download for ${fileName}${
            executionId ? ` (execution: ${executionId})` : ""
          }`
        );
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : "Unknown error occurred";
        setLastError(`Failed to download ${fileName}: ${errorMessage}`);
        console.error("Download failed:", error);
        throw error;
      } finally {
        setDownloadingFiles((prev) => {
          const newSet = new Set(prev);
          newSet.delete(fileName);
          return newSet;
        });
      }
    },
    [retryWithBackoff]
  );

  // ETL job trigger with comprehensive validation and error handling
  const triggerETLJob = useCallback(
    async (
      sourcePath: string,
      selectedFiles: string[],
      useDatabase: boolean
    ): Promise<ETLJobStatusResponse> => {
      setEtlJobInProgress(true);
      setLastError(null);

      try {
        // Validation
        if (!sourcePath.trim()) {
          throw new Error("Source path is required");
        }

        if (selectedFiles.length === 0) {
          throw new Error("At least one file must be selected");
        }

        console.log(`🚀 Starting ETL job for ${selectedFiles.length} files...`);
        console.log("Source path:", sourcePath);
        console.log("Selected files:", selectedFiles);
        console.log("Use database:", useDatabase);

        const response = await retryWithBackoff(
          () =>
            loadManagerService.triggerETLJob(
              sourcePath,
              undefined, // schemaId - let the service handle this
              selectedFiles
              // databaseConfig omitted - handled automatically by backend
            ),
          2, // Fewer retries for ETL jobs as they're expensive
          2000
        );

        console.log("✅ ETL job triggered successfully:", response);
        return response;
      } catch (error) {
        const errorMessage =
          error instanceof Error ? error.message : "Unknown error occurred";
        setLastError(`Failed to trigger ETL job: ${errorMessage}`);
        console.error("ETL job trigger failed:", error);
        throw error;
      } finally {
        setEtlJobInProgress(false);
      }
    },
    [retryWithBackoff]
  );

  return {
    downloadFile,
    downloadingFiles,
    triggerETLJob,
    etlJobInProgress,
    lastError,
    clearError,
  };
};
