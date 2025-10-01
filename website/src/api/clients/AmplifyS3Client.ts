import { S3Client, S3UploadOptions } from "../core/S3Client";

export class AmplifyS3Client implements S3Client {
  async upload(
    presignedUrl: string,
    file: File,
    options?: S3UploadOptions
  ): Promise<void> {
    console.log(`[Amplify S3] Uploading ${file.name} to AWS S3`);

    const headers: Record<string, string> = {
      "Content-Type": options?.contentType || file.type,
      ...options?.headers,
    };

    const response = await fetch(presignedUrl, {
      method: "PUT",
      body: file,
      headers,
    });

    if (!response.ok) {
      throw new Error(
        `S3 upload failed: ${response.status} ${response.statusText}`
      );
    }

    console.log(`[Amplify S3] Successfully uploaded ${file.name}`);
  }
}
