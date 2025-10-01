import { DirectApiClient } from "./clients/DirectApiClient";
import { AmplifyApiClient } from "./clients/AmplifyApiClient";
import { DirectS3Client } from "./clients/DirectS3Client";
import { AmplifyS3Client } from "./clients/AmplifyS3Client";
import { getServiceConfig, ServiceName } from "./config/services";
import { ApiClient } from "./core/ApiClient";
import { S3Client } from "./core/S3Client";

// Create a cached client registry to avoid creating multiple instances
const clientCache = new Map<ServiceName, ApiClient>();
let s3ClientCache: S3Client | null = null;

/**
 * Creates an appropriate API client based on the environment configuration.
 * In development (VITE_APP_BYPASS_AUTH=true), creates DirectApiClient for local services.
 * In production, creates AmplifyApiClient for AWS API Gateway.
 *
 * @param service The service name to create a client for
 * @returns Configured ApiClient instance
 */
export function createApiClient(service: ServiceName): ApiClient {
  // Return cached client if it exists
  if (clientCache.has(service)) {
    return clientCache.get(service)!;
  }

  const config = getServiceConfig();
  const serviceConfig = config[service];

  let client: ApiClient;

  if (import.meta.env.VITE_APP_BYPASS_AUTH === "true") {
    // Development: Direct HTTP client
    if (!serviceConfig.endpoint) {
      throw new Error(`No endpoint configured for service: ${service}`);
    }
    client = new DirectApiClient(serviceConfig.endpoint);
    console.log(
      `[API Factory] Created DirectApiClient for ${service} -> ${serviceConfig.endpoint}`
    );
  } else {
    // Production: AWS Amplify client
    if (!serviceConfig.apiName) {
      throw new Error(`No API name configured for service: ${service}`);
    }
    client = new AmplifyApiClient(serviceConfig.apiName);
    console.log(
      `[API Factory] Created AmplifyApiClient for ${service} -> ${serviceConfig.apiName}`
    );
  }

  // Cache the client
  clientCache.set(service, client);
  return client;
}

/**
 * Creates an appropriate S3 client based on the environment configuration.
 * In development (VITE_APP_BYPASS_AUTH=true), creates DirectS3Client for LocalStack.
 * In production, creates AmplifyS3Client for AWS S3.
 *
 * @returns Configured S3Client instance
 */
export function createS3Client(): S3Client {
  // Return cached client if it exists
  if (s3ClientCache) {
    return s3ClientCache;
  }

  let client: S3Client;

  if (import.meta.env.VITE_APP_BYPASS_AUTH === "true") {
    // Development: Direct S3 client with LocalStack URL correction
    client = new DirectS3Client();
    console.log(`[S3 Factory] Created DirectS3Client for LocalStack`);
  } else {
    // Production: AWS S3 client
    client = new AmplifyS3Client();
    console.log(`[S3 Factory] Created AmplifyS3Client for AWS S3`);
  }

  // Cache the client
  s3ClientCache = client;

  return client;
}

/**
 * Clear the client cache. Useful for testing or when configuration changes.
 */
export function clearApiClientCache(): void {
  clientCache.clear();
  s3ClientCache = null;
}
