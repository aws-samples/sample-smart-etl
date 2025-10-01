/**
 * A simple service to store file references globally
 * This allows us to access the actual File objects across components
 */
class FileStorageService {
  private files: Map<string, File> = new Map();

  storeFile(fileId: string, file: File): void {
    this.files.set(fileId, file);
  }

  getFile(fileId: string): File | undefined {
    return this.files.get(fileId);
  }

  hasFile(fileId: string): boolean {
    return this.files.has(fileId);
  }

  removeFile(fileId: string): boolean {
    return this.files.delete(fileId);
  }

  clear(): void {
    this.files.clear();
  }
}

// Export a singleton instance
export const fileStorageService = new FileStorageService();

export default fileStorageService;
