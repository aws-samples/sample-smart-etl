import { createApiClient } from "../api/factory";
import { ApiClient } from "../api/core/ApiClient";

export interface Migration {
  id: string;
  job_name: string;
  schema_id: string;
  schema_name?: string;
  status: string;
  progress: number;
  created_at: string;
  owner: string;
}

export interface MigrationCreate {
  job_name: string;
  schema_id: string;
}

export interface Schema {
  id: string;
  schema_id: string;
  name: string;
  description?: string;
}

class MigrationService {
  private migrationApiClient: ApiClient;
  private schemaApiClient: ApiClient;

  constructor() {
    this.migrationApiClient = createApiClient("migrations");
    this.schemaApiClient = createApiClient("schema");
  }

  async getMigrations(): Promise<Migration[]> {
    return this.migrationApiClient.get("migrations/", { requiresAuth: true });
  }

  async createMigration(migration: MigrationCreate): Promise<Migration> {
    return this.migrationApiClient.post("migrations/", migration, {
      requiresAuth: true,
    });
  }

  async getSchemas(): Promise<Schema[]> {
    return this.schemaApiClient.get("schemas", { requiresAuth: true });
  }

  async getMigration(id: string): Promise<Migration> {
    return this.migrationApiClient.get(`migrations/${id}`, {
      requiresAuth: true,
    });
  }

  async deleteMigration(id: string): Promise<void> {
    return this.migrationApiClient.delete(`migrations/${id}`, {
      requiresAuth: true,
    });
  }
}

export const migrationService = new MigrationService();
