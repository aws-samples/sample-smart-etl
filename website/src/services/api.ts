import { createApiClient } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";

// API Service for connecting frontend to backend services
export class ApiService {
  private apiClient: ApiClient;

  constructor() {
    this.apiClient = createApiClient("schema");
  }

  // Schema Definition API endpoints
  async getSchemas(): Promise<any[]> {
    return this.apiClient.get("schemas", { requiresAuth: true });
  }

  async createSchema(schema: { name: string; description?: string }) {
    return this.apiClient.post("schemas", schema, { requiresAuth: true });
  }

  async getSchema(schemaId: string) {
    return this.apiClient.get(`schemas/${schemaId}`, { requiresAuth: true });
  }

  async updateSchema(
    schemaId: string,
    schema: {
      name?: string;
      description?: string;
      tables?: any[];
      processing_order?: string[];
      processing_order_set?: boolean;
      table_count?: number;
    }
  ) {
    // Clean the schema payload by removing UI-specific fields
    const cleanedSchema = {
      name: schema.name,
      description: schema.description,
      processing_order: schema.processing_order || [],
      processing_order_set: schema.processing_order_set || false,
      table_count: schema.table_count,
      tables:
        schema.tables?.map((table) => ({
          table_id: table.table_id,
          name: table.name,
          description: table.description,
          columns:
            table.columns?.map((column: any) => {
              const { display_type, ...cleanColumn } = column;
              return cleanColumn;
            }) || [],
          relationships:
            table.relationships?.map((relationship: any) => {
              const { foreign_key_reference, ...cleanRelationship } =
                relationship;
              return cleanRelationship;
            }) || [],
          constraints: table.constraints,
          position: table.position,
        })) || [],
    };

    return this.apiClient.put(`schemas/${schemaId}`, cleanedSchema, {
      requiresAuth: true,
    });
  }

  async deleteSchema(schemaId: string) {
    return this.apiClient.delete(`schemas/${schemaId}`, { requiresAuth: true });
  }

  async addTable(
    schemaId: string,
    table: { name: string; description?: string }
  ) {
    return this.apiClient.post(`schemas/${schemaId}/tables`, table, {
      requiresAuth: true,
    });
  }

  async addColumn(
    schemaId: string,
    tableId: string,
    column: {
      name: string;
      type: string;
      description?: string;
      nullable?: boolean;
      mandatory?: boolean;
      primary_key?: boolean;
      foreign_key?: boolean;
      unique?: boolean;
      default_value?: any;
    }
  ) {
    return this.apiClient.post(
      `schemas/${schemaId}/tables/${tableId}/columns`,
      column,
      { requiresAuth: true }
    );
  }

  async validateSchema(schemaId: string) {
    return this.apiClient.post(`schemas/${schemaId}/validate`, undefined, {
      requiresAuth: true,
    });
  }

  async exportSchema(schemaId: string): Promise<string> {
    const content = await this.apiClient.get(`schemas/${schemaId}/export`, {
      requiresAuth: true,
    });
    return atob(content);
  }

  async exportSchemaReduced(schemaId: string): Promise<string> {
    let content = await this.apiClient.get(
      `schemas/${schemaId}/export/reduced`,
      { requiresAuth: true }
    );

    // Handle case where content might be returned as string directly
    if (typeof content === "string") {
      // Check if content is base64 encoded and decode if necessary
      try {
        if (content.match(/^[A-Za-z0-9+/]+=*$/)) {
          content = atob(content);
        }
      } catch (e) {
        // Not base64, use as is
      }
    }

    return content;
  }

  // Health check endpoints
  async checkSchemaApiHealth() {
    return this.apiClient.get("health", { requiresAuth: true });
  }
}

// Create and export a configured API instance
export const apiService = new ApiService();

// Default export for convenience
export default apiService;
