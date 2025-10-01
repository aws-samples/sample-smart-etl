import { API_NAME } from "../../components/Auth";

export interface ServiceEndpoint {
  endpoint?: string;
  apiName?: string;
}

export interface ServiceConfig {
  schema: ServiceEndpoint;
  codeGeneration: ServiceEndpoint;
  migrations: ServiceEndpoint;
  sourceData: ServiceEndpoint;
  mappings: ServiceEndpoint;
  load: ServiceEndpoint;
  codeExecution: ServiceEndpoint;
}

export function getServiceConfig(): ServiceConfig {
  if (import.meta.env.VITE_APP_BYPASS_AUTH === "true") {
    // Development configuration - direct local endpoints
    return {
      schema: {
        endpoint:
          import.meta.env.VITE_APP_SCHEMA_API_ENDPOINT ||
          "http://localhost:8000",
      },
      codeGeneration: {
        endpoint:
          import.meta.env.VITE_APP_CODE_GEN_API_ENDPOINT ||
          "http://localhost:8006",
      },
      migrations: {
        endpoint:
          import.meta.env.VITE_APP_MIGRATIONS_API_ENDPOINT ||
          "http://localhost:8005",
      },
      sourceData: {
        endpoint:
          import.meta.env.VITE_APP_SOURCE_DATA_API_ENDPOINT ||
          "http://localhost:8004",
      },
      mappings: {
        endpoint:
          import.meta.env.VITE_APP_MAPPINGS_API_ENDPOINT ||
          "http://localhost:8003",
      },
      load: {
        endpoint:
          import.meta.env.VITE_APP_LOAD_API_ENDPOINT || "http://localhost:8008",
      },
      codeExecution: {
        endpoint:
          import.meta.env.VITE_APP_CODE_EXECUTION_API_ENDPOINT ||
          "http://localhost:8007",
      },
    };
  }

  // Production configuration - all through AWS API Gateway
  // Using API_NAME imported from Auth component to ensure consistency
  return {
    schema: { apiName: API_NAME },
    codeGeneration: { apiName: API_NAME },
    migrations: { apiName: API_NAME },
    sourceData: { apiName: API_NAME },
    mappings: { apiName: API_NAME },
    load: { apiName: API_NAME },
    codeExecution: { apiName: API_NAME },
  };
}

// Export service names as a type for better type safety
export type ServiceName = keyof ServiceConfig;
