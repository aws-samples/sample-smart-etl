import { useCallback, useEffect, useState } from "react";
import type { CodeGenerationResponse } from "../services/codeGenerationService";
import { codeGenerationService } from "../services/codeGenerationService";

interface UseCodeGenerationDataReturn {
  job: CodeGenerationResponse | null;
  loading: boolean;
  error: string | null;
  refresh: () => void;
}

export const useCodeGenerationData = (
  jobId?: string,
  shouldPoll: boolean = false
): UseCodeGenerationDataReturn => {
  const [job, setJob] = useState<CodeGenerationResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isInitialLoad, setIsInitialLoad] = useState(true);

  const fetchJobDetails = useCallback(
    async (isRefresh = false) => {
      if (!jobId) {
        setLoading(false);
        setError(null);
        setJob(null);
        return;
      }

      try {
        setError(null);
        // Only show loading spinner on initial load, not on refresh/polling
        if (!isRefresh && isInitialLoad) {
          setLoading(true);
        }

        const data = await codeGenerationService.getJobDetails(jobId);
        setJob(data);

        if (isInitialLoad) {
          setIsInitialLoad(false);
        }
      } catch (err) {
        console.error("Failed to fetch job details:", err);

        // Handle different types of errors
        const isNotFoundError =
          err instanceof Error &&
          (err.message.includes("404") ||
            err.message.includes("not found") ||
            err.message.includes("Job not found"));

        if (isNotFoundError) {
          // Job doesn't exist yet - this is normal for new migrations
          // Don't show an error, just set job to null for empty state
          setJob(null);
          setError(null);
          console.log(
            `📋 No code generation job found for ${jobId} - showing empty state`
          );
        } else {
          // Actual error (network, server, etc.) - show the error
          setError(
            err instanceof Error ? err.message : "Failed to load job details"
          );
        }

        if (isInitialLoad) {
          setIsInitialLoad(false);
        }
      } finally {
        // Only clear loading state on initial load
        if (!isRefresh && isInitialLoad) {
          setLoading(false);
        }
      }
    },
    [jobId, isInitialLoad]
  );

  const refresh = useCallback(() => {
    // Pass true to indicate this is a refresh (no loading spinner)
    fetchJobDetails(true);
  }, [fetchJobDetails]);

  // Initial load
  useEffect(() => {
    fetchJobDetails(false);
  }, [fetchJobDetails]);

  // Auto-refresh polling logic - only when shouldPoll is true
  useEffect(() => {
    if (!job || !jobId || !shouldPoll) return;

    const isActiveJob = job.status === "processing" || job.status === "pending";
    const isCompletedJob =
      job.status === "completed" || job.status === "failed";

    if (!isActiveJob && !isCompletedJob) return;

    // Smart polling intervals
    const poll_interval_active = 3000; // Poll every 3 seconds for active jobs
    const poll_interval_completed = 15000; // Poll every 15 seconds for completed jobs (for file updates)

    const pollInterval = isActiveJob
      ? poll_interval_active
      : poll_interval_completed;

    const interval = setInterval(() => {
      console.log(
        `🔄 Auto-refreshing code generation job status... (${job.status})`
      );
      refresh();
    }, pollInterval);

    return () => clearInterval(interval);
  }, [job?.status, jobId, shouldPoll, refresh]);

  return {
    job,
    loading,
    error,
    refresh,
  };
};
