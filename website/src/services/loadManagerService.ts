import { createApiClient } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";
import {
  S3FileListResponse,
  S3FileDownloadResponse,
  ETLJobResponse,
  ETLJobStatusResponse,
} from "../types/schema";
// Load Manager Service for S3 and ETL operations
export class LoadManagerService {
  private loadApiClient: ApiClient;
  constructor() {
    this.loadApiClient = createApiClient("load");
  }
  // S3 Operations
  async listS3Files(
    pathOrMigration: string,
    pathType?: string
  ): Promise<S3FileListResponse> {
    // Check if this is a migration path or S3 path
    if (pathOrMigration.startsWith("migration://")) {
      // Extract migration ID and use the migration endpoint (processed files only)
      const migrationId = pathOrMigration.replace("migration://", "");
      return this.loadApiClient.get(
        `load/list?migration_id=${encodeURIComponent(migrationId)}`,
        { requiresAuth: true }
      );
    } else {
      // Use S3 path endpoint
      return this.loadApiClient.get(
        `load/list?path=${encodeURIComponent(pathOrMigration)}`,
        { requiresAuth: true }
      );
    }
  }
  async getFileDownloadUrl(
    pathOrMigration: string,
    fileName: string,
    executionId?: string,
    pathType?: string
  ): Promise<S3FileDownloadResponse> {
    // Check if this is a migration path or S3 path
    if (pathOrMigration.startsWith("migration://")) {
      // Extract migration ID and use the migration endpoint (processed files only)
      const migrationId = pathOrMigration.replace("migration://", "");
      let url = `load/download?migration_id=${encodeURIComponent(
        migrationId
      )}&file=${encodeURIComponent(fileName)}`;

      // Add execution_id parameter if provided
      if (executionId) {
        url += `&execution_id=${encodeURIComponent(executionId)}`;
      }

      return this.loadApiClient.get(url, { requiresAuth: true });
    } else {
      // Use S3 path endpoint
      return this.loadApiClient.get(
        `load/download?path=${encodeURIComponent(
          pathOrMigration
        )}&file=${encodeURIComponent(fileName)}`,
        { requiresAuth: true }
      );
    }
  }
  // ETL Job Operations - Database configuration handled automatically by backend
  async triggerETLJob(
    sourcePath: string,
    schemaId?: string,
    selectedFiles?: string[]
  ): Promise<ETLJobResponse> {
    // Determine if the source path is an S3 path or a migration ID
    const isMigrationPath = sourcePath.startsWith("migration://");
    const payload = isMigrationPath
      ? {
          migrationId: sourcePath.replace("migration://", ""),
          schemaId,
          selectedFiles,
          // databaseConfig omitted - handled automatically by backend environment variables
        }
      : {
          s3Path: sourcePath,
          schemaId,
          selectedFiles,
          // databaseConfig omitted - handled automatically by backend environment variables
        };

    console.log(
      "Triggering ETL job with payload:",
      JSON.stringify(payload, null, 2)
    );

    try {
      // Use path without leading slash to avoid double slashes in URL
      return this.loadApiClient.post("etl/trigger", payload, {
        requiresAuth: true,
      });
    } catch (error) {
      console.error("Error triggering ETL job:", error);
      throw error;
    }
  }
  async getETLJobStatus(jobId: string): Promise<ETLJobStatusResponse> {
    return this.loadApiClient.get(`etl/status/${jobId}`, {
      requiresAuth: true,
    });
  }
  // Health check for load service
  async checkLoadApiHealth() {
    return this.loadApiClient.get("health", { requiresAuth: true });
  }
}
// Create and export a configured Load Manager instance
export const loadManagerService = new LoadManagerService();
// Default export for convenience
export default loadManagerService;
