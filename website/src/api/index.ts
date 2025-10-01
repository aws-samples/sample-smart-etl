// Core API exports
export type { ApiClient, RequestOptions } from "./core/ApiClient";
export type { S3Client, S3UploadOptions } from "./core/S3Client";

// Client implementations
export { DirectApiClient } from "./clients/DirectApiClient";
export { AmplifyApiClient } from "./clients/AmplifyApiClient";
export { DirectS3Client } from "./clients/DirectS3Client";
export { AmplifyS3Client } from "./clients/AmplifyS3Client";

// Configuration
export type { ServiceConfig, ServiceName } from "./config/services";
export { getServiceConfig } from "./config/services";

// Factory
export {
  createApiClient,
  createS3Client,
  clearApiClientCache,
} from "./factory";
