# Centralized API Client Architecture

## Overview

This application uses a centralized API client architecture that provides a unified interface for all backend API calls while automatically handling environment-specific routing and authentication.

## Architecture

### Core Components

```
src/api/
├── core/
│   ├── ApiClient.ts           # Common interface for all API operations
│   └── S3Client.ts            # Common interface for S3 operations
├── clients/
│   ├── DirectApiClient.ts     # Development client (direct HTTP)
│   ├── AmplifyApiClient.ts    # Production client (AWS Amplify)
│   ├── DirectS3Client.ts      # Development S3 client (LocalStack)
│   └── AmplifyS3Client.ts     # Production S3 client (AWS S3)
├── config/services.ts         # Service endpoint configuration
├── factory.ts                 # Environment-aware client factories
└── index.ts                   # Public exports
```

### Environment-Based Client Selection

The system automatically selects the appropriate client based on the build environment:

- **Development** (`VITE_APP_BYPASS_AUTH=true`): Uses `DirectApiClient` for direct HTTP calls to local services
- **Production** (`VITE_APP_BYPASS_AUTH=false`): Uses `AmplifyApiClient` for AWS API Gateway integration

### Service Configuration

All API endpoints are centrally configured in `config/services.ts`:

```typescript
export function getServiceConfig(): ServiceConfig {
  if (import.meta.env.VITE_APP_BYPASS_AUTH === 'true') {
    // Development endpoints
    return {
      myService: { endpoint: 'http://localhost:8000' }
    };
  }
  
  // Production configuration
  return {
    myService: { apiName: 'MyProductionAPI' }
  };
}
```

## Usage

### Creating a Service

1. **Import the factory**:
```typescript
import { createApiClient } from '../api/factory';
import { ApiClient } from '../api/core/ApiClient';
```

2. **Create your service class**:
```typescript
export class MyService {
  private apiClient: ApiClient;

  constructor() {
    this.apiClient = createApiClient('myService');
  }

  async getData(): Promise<MyData[]> {
    return this.apiClient.get('data', { requiresAuth: true });
  }

  async createData(data: MyData): Promise<MyData> {
    return this.apiClient.post('data', data, { requiresAuth: true });
  }
}
```

### API Client Interface

All clients implement the same interface:

```typescript
interface ApiClient {
  get<T>(path: string, options?: RequestOptions): Promise<T>;
  post<T>(path: string, body?: any, options?: RequestOptions): Promise<T>;
  put<T>(path: string, body?: any, options?: RequestOptions): Promise<T>;
  delete<T>(path: string, options?: RequestOptions): Promise<T>;
}
```

### Request Options

```typescript
interface RequestOptions {
  headers?: Record<string, string>;
  requiresAuth?: boolean; // Default: true
}
```

## S3 Operations

The system also provides centralized S3 file operations with automatic environment handling.

### Using S3 Client

1. **Import the S3 factory**:
```typescript
import { createS3Client } from '../api/factory';
import { S3Client } from '../api/core/S3Client';
```

2. **Create and use S3 client**:
```typescript
export class FileService {
  private s3Client: S3Client;

  constructor() {
    this.s3Client = createS3Client();
  }

  async uploadFile(presignedUrl: string, file: File): Promise<void> {
    return this.s3Client.upload(presignedUrl, file);
  }
}
```

### S3 Client Interface

```typescript
interface S3Client {
  upload(presignedUrl: string, file: File, options?: S3UploadOptions): Promise<void>;
}

interface S3UploadOptions {
  contentType?: string;
  headers?: Record<string, string>;
}
```

### Environment Behavior

- **Development**: `DirectS3Client` automatically converts LocalStack URLs (`localstack:4566` → `localhost:4566`) for browser access
- **Production**: `AmplifyS3Client` uses presigned URLs directly with AWS S3

### LocalStack URL Correction

The development client automatically handles LocalStack connectivity issues:

```typescript
// LocalStack returns: http://localstack:4566/bucket/file
// DirectS3Client converts to: http://localhost:4566/bucket/file
// Browser can now access the LocalStack service
```

## Adding New APIs

### Step 1: Update Service Configuration

Add your new service to `config/services.ts`:

```typescript
export interface ServiceConfig {
  // ... existing services
  newService: ServiceEndpoint;
}

export function getServiceConfig(): ServiceConfig {
  if (import.meta.env.VITE_APP_BYPASS_AUTH === 'true') {
    return {
      // ... existing services
      newService: { 
        endpoint: import.meta.env.VITE_APP_NEW_SERVICE_ENDPOINT || 'http://localhost:8008' 
      }
    };
  }
  
  return {
    // ... existing services
    newService: { apiName: 'EBOSPrototypeAPI' }
  };
}
```

### Step 2: Create Service Class

Create your service in `services/newService.ts`:

```typescript
import { createApiClient } from '../api/factory';
import { ApiClient } from '../api/core/ApiClient';

export class NewService {
  private apiClient: ApiClient;

  constructor() {
    this.apiClient = createApiClient('newService');
  }

  async getItems(): Promise<Item[]> {
    return this.apiClient.get('items', { requiresAuth: true });
  }

  async createItem(item: ItemCreate): Promise<Item> {
    return this.apiClient.post('items', item, { requiresAuth: true });
  }

  async updateItem(id: string, item: ItemUpdate): Promise<Item> {
    return this.apiClient.put(`items/${id}`, item, { requiresAuth: true });
  }

  async deleteItem(id: string): Promise<void> {
    return this.apiClient.delete(`items/${id}`, { requiresAuth: true });
  }
}

export const newService = new NewService();
```

### Step 3: Environment Variables (Development Only)

For development, add the local endpoint to your `.env` file:

```bash
VITE_APP_NEW_SERVICE_ENDPOINT=http://localhost:8008
```

### Step 4: CDK Integration (Production)

Ensure your CDK API stack includes the corresponding route for production deployment.

## Benefits

### Development Experience
- **Hot reload support**: Direct HTTP calls to local services
- **No authentication overhead**: Bypass mode for faster development
- **Easy debugging**: Clear request/response logging

### Production Optimization
- **Build-time optimization**: Unused client code is eliminated via tree-shaking
- **Zero runtime overhead**: No environment checks in production bundles
- **AWS integration**: Automatic authentication and API Gateway routing

### Maintainability
- **Single source of truth**: All API configuration in one place
- **Type safety**: Consistent interfaces across all services
- **DRY principle**: No code duplication across services
- **Easy testing**: Mock the `ApiClient` interface

## Best Practices

1. **Always use the factory**: Don't instantiate clients directly
2. **Consistent paths**: Use REST conventions for your API paths
3. **Authentication by default**: Set `requiresAuth: false` only when needed
4. **Error handling**: Services should handle and transform API errors appropriately
5. **Type definitions**: Define TypeScript interfaces for all API data structures

## Troubleshooting

### Client Creation Issues
- Ensure service name exists in `ServiceConfig`
- Check environment variables are set correctly
- Verify build environment configuration

### Authentication Problems
- Confirm `requiresAuth` setting matches your API requirements
- Check Cognito configuration in production
- Verify bypass mode setting for development
