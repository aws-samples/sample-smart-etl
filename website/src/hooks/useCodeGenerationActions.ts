import { useCallback, useState } from "react";
import {
  codeGenerationService,
  type CodeGenerationRequest,
  type CodeGenerationResponse,
} from "../services/codeGenerationService";

interface UseCodeGenerationActionsReturn {
  generateCode: (
    request: CodeGenerationRequest
  ) => Promise<CodeGenerationResponse | null>;
  getFileContent: (jobId: string, fileName: string) => Promise<string | null>;
  generatingJobs: Set<string>;
}

export const useCodeGenerationActions = (): UseCodeGenerationActionsReturn => {
  const [generatingJobs, setGeneratingJobs] = useState<Set<string>>(new Set());

  const generateCode = useCallback(
    async (
      request: CodeGenerationRequest
    ): Promise<CodeGenerationResponse | null> => {
      try {
        console.log("🚀 Starting code generation...", request);

        // Generate a temporary key for tracking (since we don't have job_id yet)
        const tempKey = `${request.source_schema_path}-${Date.now()}`;
        setGeneratingJobs((prev) => new Set([...prev, tempKey]));

        const response = await codeGenerationService.generateCode(request);
        console.log("✅ Code generation started:", response);

        // Remove temporary key and add real job_id
        setGeneratingJobs((prev) => {
          const newSet = new Set(prev);
          newSet.delete(tempKey);
          newSet.add(response.job_id);
          return newSet;
        });

        return response;
      } catch (error) {
        console.error("❌ Code generation failed:", error);

        // Remove from generating set on error
        const tempKey = `${request.source_schema_path}-${Date.now()}`;
        setGeneratingJobs((prev) => {
          const newSet = new Set(prev);
          newSet.delete(tempKey);
          return newSet;
        });

        throw error;
      }
    },
    []
  );

  const getFileContent = useCallback(
    async (jobId: string, fileName: string): Promise<string | null> => {
      try {
        console.log(`📄 Getting file content: ${fileName} from job ${jobId}`);

        const response = await codeGenerationService.getFileContent(
          jobId,
          fileName
        );
        console.log(`✅ Retrieved file content: ${response.size} characters`);

        return response.content;
      } catch (error) {
        console.error(`❌ Failed to get file content for ${fileName}:`, error);
        return null;
      }
    },
    []
  );

  // Clean up completed jobs from generating set
  const cleanupCompletedJob = useCallback((jobId: string) => {
    setGeneratingJobs((prev) => {
      const newSet = new Set(prev);
      newSet.delete(jobId);
      return newSet;
    });
  }, []);

  return {
    generateCode,
    getFileContent,
    generatingJobs,
  };
};
