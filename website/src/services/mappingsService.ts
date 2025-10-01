import { createApiClient } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";

export interface MappingConfig {
  migration_id: string;
  name: string;
  description: string;
  source_schema: string;
  target_schema: string;
  created_at: string;
  valid: boolean;
  table_mappings: Record<string, any>;
  global_python_code?: string;
  natural_language_context?: string;
}

interface OptimizePromptResponse {
  optimized_prompt: string;
}

class MappingsService {
  private apiClient: ApiClient;

  constructor() {
    this.apiClient = createApiClient("mappings");
  }

  async saveMappings(
    migrationId: string,
    mappingConfig: MappingConfig
  ): Promise<void> {
    return this.apiClient.post(
      `mappings/map/${migrationId}/save`,
      mappingConfig,
      { requiresAuth: true }
    );
  }

  async loadMappings(migrationId: string): Promise<MappingConfig | null> {
    try {
      return await this.apiClient.get(`mappings/map/${migrationId}/load`, {
        requiresAuth: true,
      });
    } catch (error) {
      console.log("No existing mappings found for migration:", migrationId);
      return null;
    }
  }

  async validateMappings(
    migrationId: string,
    mappingConfig: MappingConfig
  ): Promise<any> {
    return this.apiClient.post(
      `mappings/validate/${migrationId}`,
      mappingConfig,
      { requiresAuth: true }
    );
  }

  async startMappingGeneration(
    migrationId: string
  ): Promise<{ job_id: string; status: string }> {
    return this.apiClient.post(
      `mappings/map/generate/${migrationId}`,
      {},
      { requiresAuth: true }
    );
  }

  async getMappingGenerationStatus(
    jobId: string
  ): Promise<{
    job_id: string;
    status: string;
    created_at?: string;
    completed_at?: string;
    error?: string;
  }> {
    return this.apiClient.get(`mappings/map/generate/status/${jobId}`, {
      requiresAuth: true,
    });
  }

  async optimizePrompt(prompt: string): Promise<string> {
    const response = await this.apiClient.post(
      "mappings/map/optimize-prompt",
      { prompt },
      { requiresAuth: true }
    );

    return response.optimized_prompt;
  }
}

export const mappingsService = new MappingsService();
