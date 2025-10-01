import { createApiClient } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";
import { getServiceConfig } from "../api/config/services";

export interface ExecutionRequest {
  migration_id: string;
  file_name: string;
  table_name: string;
  resource_config?: {
    memory_mb?: number;
    cpu_cores?: number;
    timeout_seconds?: number;
  };
  priority?: number;
}

export interface ExecutionResponse {
  execution_id: string;
  status: string;
  created_at: string;
  migration_id: string;
  file_name: string;
  table_name: string;
  input_path: string;
  output_path: string;
  log_path?: string;
  estimated_duration?: number;
}

export interface ExecutionStatus {
  execution_id: string;
  status: string;
  progress: number;
  current_step: string;
  created_at: string;
  updated_at: string;
  started_at?: string;
  completed_at?: string;
  estimated_completion?: string;
}

export interface ExecutionInfo {
  execution_id?: string;
  file_name: string;
  table_name: string;
  execution_status: string;
  progress: number;
  current_step: string;
  input_path: string;
  output_path: string;
  log_path?: string;
  created_at?: string;
  updated_at?: string;
  rows_processed: number;
  execution_time: number;
  input_file_size?: number;
  output_file_size?: number;
  processing_rate?: number;
  file_preview?: FilePreview;
  can_execute: boolean;
  can_retry: boolean;
  file_info: {
    name: string;
    size: number;
    generated_at: string;
  };
  error_message?: string;
  ai_analysis?: {
    root_cause: string;
    confidence_score: number;
    retry_strategy: any;
    analyzed_at: string;
  };
  failure_recommendations?: string[];
}

export interface FilePreview {
  total_rows: number;
  total_columns: number;
  preview_rows: number;
  columns: ColumnInfo[];
  sample_data: Record<string, any>[];
  has_more_data: boolean;
}

export interface ColumnInfo {
  name: string;
  type: string;
  non_null_count: number;
  sample_values: string[];
}

export interface ExecutionPreviewResponse {
  execution_id: string;
  table_name: string;
  file_name: string;
  output_path: string;
  execution_stats: {
    rows_processed: number;
    execution_time_seconds: number;
    processing_rate_rows_per_second: number;
    input_file_size: number;
    output_file_size: number;
    completed_at: string;
  };
  preview_data: FilePreview;
}

export interface ExecutionDownloadResponse {
  execution_id: string;
  download_url: string;
  expires_in_seconds: number;
  file_info: {
    file_name: string;
    file_size_bytes: number;
    last_modified?: string;
    rows_count: number;
    s3_path: string;
  };
  execution_info: {
    table_name: string;
    completed_at: string;
    processing_time_seconds: number;
  };
}

export interface ExecutionLogsResponse {
  execution_id: string;
  table_name: string;
  file_name: string;
  log_path: string;
  log_content: string;
  execution_info: {
    status: string;
    created_at: string;
    updated_at: string;
    started_at: string;
    completed_at: string;
    processing_time_seconds: number;
    rows_processed: number;
  };
  log_info: {
    file_size_bytes: number;
    last_modified?: string;
    line_count: number;
  };
}

export interface ExecutionLogDownloadResponse {
  execution_id: string;
  download_url: string;
  expires_in_seconds: number;
  file_info: {
    file_name: string;
    file_size_bytes: number;
    last_modified?: string;
    s3_path: string;
  };
  execution_info: {
    table_name: string;
    status: string;
    completed_at: string;
  };
}

export interface MigrationExecutions {
  migration_id: string;
  total_files: number;
  executions: ExecutionInfo[];
  execution_history?: ExecutionInfo[]; // All execution attempts for history section
  overall_status: string;
  completed_count: number;
  failed_count: number;
  running_count: number;
  pending_count: number;
  last_updated: string;
}

class CodeExecutionService {
  private apiClient: ApiClient;

  constructor() {
    this.apiClient = createApiClient("codeExecution");
  }

  async startExecution(request: ExecutionRequest): Promise<ExecutionResponse> {
    return this.apiClient.post("code-execution/executions/start", request, {
      requiresAuth: true,
    });
  }

  async getExecutionStatus(executionId: string): Promise<ExecutionStatus> {
    return this.apiClient.get(
      `code-execution/executions/${executionId}/status`,
      { requiresAuth: true }
    );
  }

  async getMigrationExecutions(
    migrationId: string
  ): Promise<MigrationExecutions> {
    return this.apiClient.get(
      `code-execution/executions/migration/${migrationId}`,
      { requiresAuth: true }
    );
  }

  async retryExecution(executionId: string): Promise<void> {
    return this.apiClient.post(
      `code-execution/executions/${executionId}/retry`,
      undefined,
      { requiresAuth: true }
    );
  }

  async cancelExecution(executionId: string): Promise<void> {
    return this.apiClient.post(
      `code-execution/executions/${executionId}/cancel`,
      undefined,
      { requiresAuth: true }
    );
  }

  async listExecutions(
    limit: number = 50,
    status?: string
  ): Promise<{ executions: any[]; total: number }> {
    const params = new URLSearchParams({ limit: limit.toString() });
    if (status) {
      params.append("status", status);
    }

    const path = `code-execution/executions?${params}`;
    return this.apiClient.get(path, { requiresAuth: true });
  }

  async getExecutionPreview(
    executionId: string
  ): Promise<ExecutionPreviewResponse> {
    return this.apiClient.get(
      `code-execution/executions/${executionId}/preview`,
      { requiresAuth: true }
    );
  }

  async getExecutionDownload(
    executionId: string
  ): Promise<ExecutionDownloadResponse> {
    return this.apiClient.get(
      `code-execution/executions/${executionId}/download`,
      { requiresAuth: true }
    );
  }

  async downloadExecutionFile(executionId: string): Promise<void> {
    try {
      const downloadInfo = await this.getExecutionDownload(executionId);

      // Create a temporary link and trigger download
      const link = document.createElement("a");
      link.href = downloadInfo.download_url;
      link.download = downloadInfo.file_info.file_name;
      link.target = "_blank";

      // Append to body, click, and remove
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error("Failed to download execution file:", error);
      throw error;
    }
  }

  async getExecutionLogs(executionId: string): Promise<ExecutionLogsResponse> {
    return this.apiClient.get(`code-execution/executions/${executionId}/logs`, {
      requiresAuth: true,
    });
  }

  async getExecutionLogDownload(
    executionId: string
  ): Promise<ExecutionLogDownloadResponse> {
    return this.apiClient.get(
      `code-execution/executions/${executionId}/logs/download`,
      { requiresAuth: true }
    );
  }

  async downloadExecutionLogFile(executionId: string): Promise<void> {
    try {
      const downloadInfo = await this.getExecutionLogDownload(executionId);

      // Create a temporary link and trigger download
      const link = document.createElement("a");
      link.href = downloadInfo.download_url;
      link.download = downloadInfo.file_info.file_name;
      link.target = "_blank";

      // Append to body, click, and remove
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (error) {
      console.error("Failed to download log file:", error);
      throw error;
    }
  }
}

export const codeExecutionService = new CodeExecutionService();
