import { S3Client, S3UploadOptions } from "../core/S3Client";

export class DirectS3Client implements S3Client {
  /**
   * Corrects LocalStack URLs for browser access in development
   * @param url The original presigned URL
   * @returns URL with corrected hostname for local access
   */
  private correctLocalStackUrl(url: string): string {
    // Replace localstack:4566 with localhost:4566 for browser access
    return url.replace(/localstack:4566/g, "localhost:4566");
  }

  async upload(
    presignedUrl: string,
    file: File,
    options?: S3UploadOptions
  ): Promise<void> {
    const correctedUrl = this.correctLocalStackUrl(presignedUrl);

    console.log(`[Direct S3] Uploading ${file.name} to LocalStack`);
    console.log(`[Direct S3] Original URL: ${presignedUrl}`);
    console.log(`[Direct S3] Corrected URL: ${correctedUrl}`);

    const headers: Record<string, string> = {
      "Content-Type": options?.contentType || file.type,
      ...options?.headers,
    };

    const response = await fetch(correctedUrl, {
      method: "PUT",
      body: file,
      headers,
    });

    if (!response.ok) {
      throw new Error(
        `S3 upload failed: ${response.status} ${response.statusText}`
      );
    }

    console.log(`[Direct S3] Successfully uploaded ${file.name}`);
  }
}
