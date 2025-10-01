import { createApiClient, createS3Client } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";
import { S3Client } from "../api/core/S3Client";

export interface SourceFile {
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
}

export interface SourceFileCreate {
  migration_id: string;
  file_name: string;
  file_size: number;
  content_type: string;
}

export interface FileUploadResponse {
  file_id: string;
  upload_url: string;
  file_path: string;
}

class SourceDataService {
  private apiClient: ApiClient;
  private s3Client: S3Client;

  constructor() {
    this.apiClient = createApiClient("sourceData");
    this.s3Client = createS3Client();
  }

  async createFileUpload(
    fileData: SourceFileCreate
  ): Promise<FileUploadResponse> {
    return this.apiClient.post("source-data/source/upload", fileData, {
      requiresAuth: true,
    });
  }

  async uploadFileToS3(uploadUrl: string, file: File): Promise<void> {
    return this.s3Client.upload(uploadUrl, file);
  }

  async completeFileUpload(fileId: string): Promise<void> {
    return this.apiClient.post(
      `source-data/source/upload/${fileId}/complete`,
      undefined,
      { requiresAuth: true }
    );
  }

  async getMigrationFiles(migrationId: string): Promise<SourceFile[]> {
    return this.apiClient.get(`source-data/source/files/${migrationId}`, {
      requiresAuth: true,
    });
  }

  async uploadFile(migrationId: string, file: File): Promise<SourceFile> {
    // Step 1: Create upload request
    const uploadResponse = await this.createFileUpload({
      migration_id: migrationId,
      file_name: file.name,
      file_size: file.size,
      content_type: file.type,
    });

    // Step 2: Upload file to S3
    await this.uploadFileToS3(uploadResponse.upload_url, file);

    // Step 3: Complete upload
    await this.completeFileUpload(uploadResponse.file_id);

    // Step 4: Get updated file info
    const files = await this.getMigrationFiles(migrationId);
    const uploadedFile = files.find(
      (f) => f.file_id === uploadResponse.file_id
    );

    if (!uploadedFile) {
      throw new Error("Failed to retrieve uploaded file information");
    }

    return uploadedFile;
  }

  async analyzeFile(fileId: string): Promise<any> {
    return this.apiClient.post(
      `source-data/source/analyze/${fileId}`,
      undefined,
      { requiresAuth: true }
    );
  }

  async getFileAnalysis(fileId: string): Promise<any> {
    return this.apiClient.get(`source-data/source/analysis/${fileId}`, {
      requiresAuth: true,
    });
  }

  async getPreprocessingRules(fileId: string): Promise<any> {
    return this.apiClient.get(`source-data/source/rules/${fileId}`, {
      requiresAuth: true,
    });
  }

  async savePreprocessingRules(fileId: string, rules: any): Promise<void> {
    return this.apiClient.post(`source-data/source/rules/${fileId}`, rules, {
      requiresAuth: true,
    });
  }

  async deletePreprocessingRules(fileId: string): Promise<void> {
    return this.apiClient.delete(`source-data/source/rules/${fileId}`, {
      requiresAuth: true,
    });
  }

  async processFile(fileId: string): Promise<any> {
    return this.apiClient.post(
      `source-data/source/process/${fileId}`,
      undefined,
      { requiresAuth: true }
    );
  }

  async getSchema(migrationId: string): Promise<any> {
    return this.apiClient.get(`source-data/source/schema/${migrationId}`, {
      requiresAuth: true,
    });
  }

  async generateSchema(migrationId: string): Promise<any> {
    return this.apiClient.post(
      `source-data/source/generate-schema/${migrationId}`,
      undefined,
      { requiresAuth: true }
    );
  }

  async getProcessedData(fileId: string): Promise<any> {
    return this.apiClient.get(`source-data/source/processed/${fileId}`, {
      requiresAuth: true,
    });
  }

  async deleteSourceData(migrationId: string): Promise<void> {
    return this.apiClient.delete(
      `source-data/source/migration/${migrationId}`,
      { requiresAuth: true }
    );
  }

  async startAIAnalysis(
    migrationId: string,
    userContext: string = ""
  ): Promise<{ job_id: string; status: string }> {
    return this.apiClient.post(
      `source-data/source/ai-analysis/${migrationId}`,
      { user_context: userContext },
      { requiresAuth: true }
    );
  }

  async getAIAnalysisStatus(
    jobId: string
  ): Promise<{
    job_id: string;
    status: string;
    created_at?: string;
    completed_at?: string;
    error?: string;
  }> {
    return this.apiClient.get(
      `source-data/source/ai-analysis/status/${jobId}`,
      { requiresAuth: true }
    );
  }

  async getAIAnalysis(migrationId: string): Promise<any> {
    return this.apiClient.get(`source-data/source/ai-analysis/${migrationId}`, {
      requiresAuth: true,
    });
  }
}

export const sourceDataService = new SourceDataService();
