export interface S3UploadOptions {
  contentType?: string;
  headers?: Record<string, string>;
}

export interface S3Client {
  /**
   * Upload a file to S3 using a presigned URL
   * @param presignedUrl The presigned URL from the backend
   * @param file The file to upload
   * @param options Optional upload configuration
   */
  upload(
    presignedUrl: string,
    file: File,
    options?: S3UploadOptions
  ): Promise<void>;
}
