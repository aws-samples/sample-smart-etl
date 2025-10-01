import { createApiClient } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";

export interface CodeGenerationRequest {
  source_schema_path: string;
  target_schema_path: string;
  migration_mapping_path: string;
  output_format?: string;
  generate_tests?: boolean;
  include_validation?: boolean;
}

export interface CodeGenerationResponse {
  job_id: string;
  status: string;
  created_at: string;
  completed_at?: string;
  updated_at?: string;
  overall_progress: number;
  current_step?: string;
  current_agent?: string;
  generated_files: GeneratedFile[];
  validation_results?: ValidationResult;
  download_url?: string;
  processing_stats: ProcessingStats;
  error_message?: string;
  error_details?: any;
}

export interface GeneratedFile {
  name: string;
  path: string;
  type: string;
  size: number;
  lines: number;
  generated_at?: string;
}

export interface ValidationResult {
  is_valid: boolean;
  syntax_errors: string[];
  quality_score: number;
  warnings: string[];
  suggestions: string[];
}

export interface ProcessingStats {
  pipeline_type: string;
  tables_discovered: number;
  files_generated: number;
  validation_score: number;
  agents_completed: number;
  total_agents: number;
  estimated_duration?: string;
}

export interface JobStatusResponse {
  job_id: string;
  status: string;
  progress: number;
  current_step: string;
  created_at: string;
  updated_at: string;
  estimated_completion?: string;
}

class CodeGenerationService {
  private apiClient: ApiClient;

  constructor() {
    this.apiClient = createApiClient("codeGeneration");
  }

  async generateCode(
    request: CodeGenerationRequest
  ): Promise<CodeGenerationResponse> {
    return this.apiClient.post("code-generation/generate-code", request, {
      requiresAuth: true,
    });
  }

  async getJobStatus(jobId: string): Promise<JobStatusResponse> {
    return this.apiClient.get(`code-generation/jobs/${jobId}/status`, {
      requiresAuth: true,
    });
  }

  async getJobDetails(jobId: string): Promise<CodeGenerationResponse> {
    return this.apiClient.get(`code-generation/jobs/${jobId}`, {
      requiresAuth: true,
    });
  }

  async listJobs(
    limit: number = 50,
    status?: string,
    migrationId?: string
  ): Promise<{ jobs: any[]; total: number }> {
    const params = new URLSearchParams({ limit: limit.toString() });
    if (status) {
      params.append("status", status);
    }
    if (migrationId) {
      params.append("migration_id", migrationId);
    }

    const path = `code-generation/jobs?${params}`;
    return this.apiClient.get(path, { requiresAuth: true });
  }

  async getJobsByMigration(
    migrationId: string,
    limit: number = 50
  ): Promise<{ jobs: any[]; total: number }> {
    return this.listJobs(limit, undefined, migrationId);
  }

  async getFileContent(
    jobId: string,
    fileName: string
  ): Promise<{
    job_id: string;
    file_name: string;
    content: string;
    size: number;
    source: string;
  }> {
    return this.apiClient.get(
      `code-generation/jobs/${jobId}/files/${fileName}/content`,
      { requiresAuth: true }
    );
  }
}

export const codeGenerationService = new CodeGenerationService();
