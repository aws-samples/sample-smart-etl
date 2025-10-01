import React, { useState, useCallback, useEffect } from "react";
import {
  Container,
  Header,
  Box,
  SpaceBetween,
  Form,
  FormField,
  Button,
  Table,
  Alert,
  Select,
  ProgressBar,
  StatusIndicator,
  Checkbox,
  Modal,
  Icon,
} from "@cloudscape-design/components";
import { useLoadManagerData } from "../hooks/useLoadManagerData";
import { useLoadManagerActions } from "../hooks/useLoadManagerActions";

// Type definitions
type FileItem = {
  name?: string;
  file_name?: string;
  file_id?: string;
  size?: number;
  file_size?: number;
  lastModified?: Date;
  updated_at?: string;
  executionId?: string;
  execution_id?: string;
  status?: string;
};

const LoadManager: React.FC = () => {
  // Form state
  const [inputType] = useState<"migrationid">("migrationid");
  const [migrationId, setMigrationId] = useState("");
  const [selectedFiles, setSelectedFiles] = useState<Set<string>>(new Set());
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const [downloadSuccessMessage, setDownloadSuccessMessage] = useState("");

  // Data load job state
  const [currentETLJobId, setCurrentETLJobId] = useState<string | undefined>(
    undefined
  );
  const [shouldPollETL, setShouldPollETL] = useState(false);
  const [interpolatedProgress, setInterpolatedProgress] = useState(0);
  const [lastRealProgress, setLastRealProgress] = useState(0);
  const [lastProgressUpdate, setLastProgressUpdate] = useState<number>(
    Date.now()
  );

  const currentPath = migrationId;
  const isValidPath = !!migrationId.trim();

  // Custom hooks
  const {
    files,
    migrationFiles,
    availableMigrations,
    etlJobStatus,
    loading,
    errors,
    loadFiles,
    clearErrors,
    removeError,
    refresh,
  } = useLoadManagerData(
    inputType,
    "",
    migrationId,
    currentETLJobId,
    shouldPollETL
  );

  const {
    downloadFile,
    downloadingFiles,
    triggerETLJob,
    etlJobInProgress,
    lastError: actionError,
    clearError: clearActionError,
  } = useLoadManagerActions();

  // Computed values
  const currentFiles = migrationFiles;
  const currentFileKeys = migrationFiles.map((file) => file.file_id);

  const isAllFilesSelected =
    currentFiles.length > 0 && selectedFiles.size === currentFileKeys.length;
  const isIndeterminate =
    selectedFiles.size > 0 && selectedFiles.size < currentFileKeys.length;

  // Load ETL job status helpers
  const isETLRunning = etlJobStatus?.status === "RUNNING";
  const isETLCompleted = etlJobStatus?.status === "COMPLETED";
  const isETLFailed = etlJobStatus?.status === "FAILED";

  // Utility functions
  const formatFileSize = useCallback((bytes: number): string => {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let size = bytes;
    let unitIndex = 0;

    while (size >= 1024 && unitIndex < units.length - 1) {
      size /= 1024;
      unitIndex++;
    }

    return `${size.toFixed(size < 10 ? 1 : 0)} ${units[unitIndex]}`;
  }, []);

  const getStatusIndicator = useCallback((status: string) => {
    const statusMap = {
      RUNNING: { type: "in-progress" as const, text: "Running" },
      COMPLETED: { type: "success" as const, text: "Completed" },
      FAILED: { type: "error" as const, text: "Failed" },
      PENDING: { type: "pending" as const, text: "Pending" },
    };
    const statusInfo = statusMap[status as keyof typeof statusMap] || {
      type: "pending" as const,
      text: "Unknown",
    };
    return (
      <StatusIndicator type={statusInfo.type}>
        {statusInfo.text}
      </StatusIndicator>
    );
  }, []);

  // Calculate smooth interpolated progress
  const getDisplayProgress = useCallback(() => {
    const realProgress = etlJobStatus?.progress || (etlJobInProgress ? 10 : 0);

    // If job is completed, always show 100%
    if (isETLCompleted) return 100;

    // If job failed, show the last known progress
    if (isETLFailed) return realProgress;

    // Use interpolated progress for smoother experience
    return Math.max(realProgress, interpolatedProgress);
  }, [
    etlJobStatus?.progress,
    etlJobInProgress,
    isETLCompleted,
    isETLFailed,
    interpolatedProgress,
  ]);

  // Effect to track real progress changes and update interpolation
  useEffect(() => {
    const realProgress = etlJobStatus?.progress || (etlJobInProgress ? 10 : 0);

    // If real progress has increased, update our tracking
    if (realProgress > lastRealProgress) {
      setLastRealProgress(realProgress);
      setInterpolatedProgress(realProgress);
      setLastProgressUpdate(Date.now());
    }
  }, [etlJobStatus?.progress, etlJobInProgress, lastRealProgress]);

  // Effect for smooth progress interpolation when progress stalls
  useEffect(() => {
    if (!isETLRunning || isETLCompleted || isETLFailed) {
      return;
    }

    const interval = setInterval(() => {
      const now = Date.now();
      const timeSinceLastUpdate = now - lastProgressUpdate;

      // If progress hasn't updated in 5+ seconds, start interpolating
      if (timeSinceLastUpdate > 5000) {
        setInterpolatedProgress((prev) => {
          // Don't interpolate beyond 85% to avoid false completion
          const maxInterpolated = Math.min(lastRealProgress + 15, 85);

          // Slow interpolation: 0.5% every 3 seconds
          const increment = 0.5;
          const newProgress = Math.min(prev + increment, maxInterpolated);

          return newProgress;
        });
      }
    }, 3000); // Check every 3 seconds

    return () => clearInterval(interval);
  }, [
    isETLRunning,
    isETLCompleted,
    isETLFailed,
    lastProgressUpdate,
    lastRealProgress,
  ]);

  // Reset interpolation when data load job starts
  useEffect(() => {
    if (etlJobInProgress && !isETLRunning) {
      setInterpolatedProgress(10);
      setLastRealProgress(10);
      setLastProgressUpdate(Date.now());
    }
  }, [etlJobInProgress, isETLRunning]);

  // Reset interpolation when data load job completes
  useEffect(() => {
    if (isETLCompleted || isETLFailed) {
      setInterpolatedProgress(0);
      setLastRealProgress(0);
    }
  }, [isETLCompleted, isETLFailed]);

  // Auto-load files when migration selection changes
  useEffect(() => {
    if (migrationId && migrationId.trim()) {
      clearErrors();
      clearActionError();
      setSelectedFiles(new Set());
      loadFiles(inputType, migrationId);
    }
  }, [migrationId, loadFiles, inputType, clearErrors, clearActionError]);

  // Event handlers
  const handlePathSubmit = useCallback(async () => {
    if (!isValidPath) return;

    clearErrors();
    clearActionError();
    setSelectedFiles(new Set());

    await loadFiles(inputType, currentPath);
  }, [
    isValidPath,
    clearErrors,
    clearActionError,
    loadFiles,
    inputType,
    currentPath,
  ]);

  const handleDownload = useCallback(
    async (fileName: string, executionId?: string) => {
      const sourcePath = `migration://${migrationId}`;
      try {
        await downloadFile(sourcePath, fileName, executionId);

        // Show success message with specific download details
        const executionIdDisplay = executionId
          ? ` (${executionId.slice(0, 8)})`
          : "";
        const successMessage = `✅ ETL File "${fileName}"${executionIdDisplay} downloaded successfully!`;
        setDownloadSuccessMessage(successMessage);
        setDownloadSuccess(true);

        // Hide success message after 3 seconds
        setTimeout(() => setDownloadSuccess(false), 3000);
      } catch (error) {
        // Error is already handled in the hook
      }
    },
    [migrationId, downloadFile]
  );

  const handleFileSelection = useCallback(
    (fileKey: string, checked: boolean) => {
      setSelectedFiles((prev) => {
        const newSet = new Set(prev);
        if (checked) {
          newSet.add(fileKey);
        } else {
          newSet.delete(fileKey);
        }
        return newSet;
      });
    },
    []
  );

  const handleSelectAllFiles = useCallback(
    (checked: boolean) => {
      if (checked) {
        setSelectedFiles(new Set(currentFileKeys));
      } else {
        setSelectedFiles(new Set());
      }
    },
    [currentFileKeys]
  );

  const handleProceedWithSelected = useCallback(() => {
    if (selectedFiles.size === 0) return;
    setShowConfirmModal(true);
  }, [selectedFiles.size]);

  const handleETLTrigger = useCallback(async () => {
    if (selectedFiles.size === 0) return;

    setShowConfirmModal(false);
    clearErrors();
    clearActionError();

    try {
      const sourcePath = `migration://${migrationId}`;

      const selectedFilesList = Array.from(selectedFiles).map((executionId) => {
        const migrationFile = migrationFiles.find(
          (file) => file.file_id === executionId
        );
        if (migrationFile) {
          const shortExecutionId = executionId.slice(0, 8);
          return `${shortExecutionId}:${migrationFile.file_name}`;
        }
        return executionId;
      });

      const response = await triggerETLJob(sourcePath, selectedFilesList, true);

      // Set up polling for the data load job
      if (response.jobId) {
        setCurrentETLJobId(response.jobId);
        setShouldPollETL(true);
      }
    } catch (error) {
      // Error is already handled in the hook
    }
  }, [
    selectedFiles,
    migrationId,
    migrationFiles,
    triggerETLJob,
    clearErrors,
    clearActionError,
  ]);

  // Error rendering - filter out migration loading errors when there are no migrations
  const renderErrors = () => {
    const allErrors = [...errors];
    if (actionError) {
      allErrors.push({
        type: "unknown" as const,
        message: actionError,
        retryable: true,
        timestamp: Date.now(),
      });
    }

    // Filter out migration loading errors if we have no migrations and it's not a critical error
    const filteredErrors = allErrors.filter((error) => {
      // Don't show migration loading errors if we simply have no migrations available
      if (
        error.message.includes("loading available migrations") &&
        availableMigrations.length === 0 &&
        !loading.migrations
      ) {
        return false;
      }
      return true;
    });

    if (filteredErrors.length === 0) return null;

    return (
      <SpaceBetween direction="vertical" size="s">
        {filteredErrors.map((error, index) => (
          <Alert
            key={`${error.timestamp}-${index}`}
            type={error.type === "validation" ? "warning" : "error"}
            dismissible
            onDismiss={() => {
              const originalIndex = allErrors.findIndex(
                (e) => e.timestamp === error.timestamp
              );
              if (originalIndex < errors.length) {
                removeError(originalIndex);
              } else {
                clearActionError();
              }
            }}
            action={
              error.retryable ? (
                <Button
                  onClick={() => {
                    if (
                      error.message.includes("loading available migrations")
                    ) {
                      // Retry loading migrations specifically
                      clearErrors();
                    } else {
                      handlePathSubmit();
                    }
                  }}
                >
                  Retry
                </Button>
              ) : undefined
            }
          >
            <Box>
              <Box variant="strong">{error.message}</Box>
              {error.details && (
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xs" }}
                >
                  {error.details}
                </Box>
              )}
            </Box>
          </Alert>
        ))}
      </SpaceBetween>
    );
  };

  // Hero section with dynamic styling
  const getHeroConfig = () => {
    if (isETLCompleted)
      return {
        bg: "linear-gradient(135deg, #52c41a 0%, #73d13d 100%)",
        title: "✅ Load Complete",
        subtitle: "Your files have been successfully processed",
      };
    if (isETLFailed)
      return {
        bg: "linear-gradient(135deg, #ff4d4f 0%, #ff7875 100%)",
        title: "❌ Load Failed",
        subtitle: "The data load job encountered an error and was stopped",
      };
    if (isETLRunning || etlJobInProgress || (currentETLJobId && shouldPollETL))
      return {
        bg: "linear-gradient(135deg, #fa8c16 0%, #ffa940 100%)",
        title: "⚡ Processing Files...",
        subtitle: "Running and processing your selected files",
      };
    return {
      bg: "linear-gradient(135deg, #667eea 0%, #764ba2 100%)",
      title: "🚀 Load Manager",
      subtitle: "Load migration files into your database",
    };
  };

  const renderHeroSection = () => {
    const config = getHeroConfig();
    return (
      <div
        style={{
          padding: "20px",
          borderRadius: "8px",
          color: "white",
          background: config.bg,
          textAlign: "center",
        }}
      >
        <h2
          style={{ fontSize: "24px", fontWeight: "600", margin: "0 0 8px 0" }}
        >
          {config.title}
        </h2>
        <p style={{ fontSize: "16px", margin: 0, opacity: 0.9 }}>
          {config.subtitle}
        </p>
      </div>
    );
  };

  return (
    <Container>
      <SpaceBetween direction="vertical" size="xl">
        {/* Hero Section */}
        {renderHeroSection()}

        {/* Error Display */}
        {renderErrors()}

        {/* Download Success Message */}
        {downloadSuccess && (
          <Alert
            type="success"
            dismissible
            onDismiss={() => setDownloadSuccess(false)}
          >
            {downloadSuccessMessage}
          </Alert>
        )}

        {/* No Migrations Available Message */}
        {!loading.migrations && availableMigrations.length === 0 && (
          <Alert type="info" header="No migrations available">
            <Box>
              <Box variant="p">
                There are currently no migrations available to load files from.
              </Box>
              <Box variant="p" margin={{ top: "s" }}>
                To use the Load Manager, you'll need to:
              </Box>
              <Box margin={{ top: "s", left: "m" }}>
                <Box variant="p">• Create and run a migration first</Box>
                <Box variant="p">
                  • Ensure the migration has completed successfully
                </Box>
                <Box variant="p">
                  • Check that the migration service is running
                </Box>
              </Box>
            </Box>
          </Alert>
        )}

        {/* Main Form */}
        <Form>
          <FormField
            label="Migration ID"
            description={
              availableMigrations.length === 0
                ? "No migrations available to select from"
                : "Select a migration from the available migrations"
            }
          >
            <Select
              selectedOption={
                loading.migrations
                  ? {
                      label: "Loading Migration ID...",
                      value: "",
                      disabled: true,
                    }
                  : migrationId
                  ? {
                      label: `${
                        availableMigrations.find((m) => m.id === migrationId)
                          ?.job_name || migrationId
                      } (${migrationId})`,
                      value: migrationId,
                      description: availableMigrations.find(
                        (m) => m.id === migrationId
                      )?.schema_name,
                    }
                  : null
              }
              onChange={({ detail }) =>
                setMigrationId(detail.selectedOption?.value || "")
              }
              options={availableMigrations.map((migration) => ({
                label: `${migration.job_name} (${migration.id})`,
                value: migration.id,
                description: `${migration.schema_name} • Created: ${new Date(
                  migration.created_at
                ).toLocaleDateString()}`,
              }))}
              placeholder={
                availableMigrations.length === 0
                  ? "No migrations available"
                  : "Select a migration"
              }
              loadingText="Loading migrations..."
              statusType={loading.migrations ? "loading" : "finished"}
              empty="No migrations available"
              filteringType="auto"
              disabled={availableMigrations.length === 0 || loading.migrations}
            />
          </FormField>
        </Form>

        {/* Files Table */}
        <Table<FileItem>
          columnDefinitions={[
            {
              id: "select",
              header: (
                <Checkbox
                  checked={isAllFilesSelected}
                  indeterminate={isIndeterminate}
                  onChange={({ detail }) =>
                    handleSelectAllFiles(detail.checked)
                  }
                />
              ),
              cell: (item) => {
                const fileKey = "name" in item ? item.name! : item.file_id!;
                return (
                  <Checkbox
                    checked={selectedFiles.has(fileKey)}
                    onChange={({ detail }) =>
                      handleFileSelection(fileKey, detail.checked)
                    }
                  />
                );
              },
              width: 50,
            },
            {
              id: "execution_ID",
              header: "Execution ID",
              cell: (item: FileItem) => {
                const executionId =
                  "executionId" in item ? item.executionId : item.execution_id;

                return (
                  <Box>
                    <Box variant="strong" fontSize="body-s">
                      {executionId ? executionId.slice(0, 8) : "N/A"}
                    </Box>
                  </Box>
                );
              },
              width: 120,
              minWidth: 100,
            },
            {
              id: "name",
              header: "File Name",
              cell: (item) => item.file_name,
              sortingField: "file_name",
            },
            {
              id: "size",
              header: "Size",
              cell: (item) => {
                const size = item.file_size;
                return formatFileSize(size || 0);
              },
              sortingField: "file_size",
            },
            {
              id: "lastModified",
              header: "Last Modified",
              cell: (item) => {
                const date = item.updated_at
                  ? new Date(item.updated_at)
                  : new Date();
                return date.toLocaleString();
              },
              sortingField: "updated_at",
            },
            {
              id: "status",
              header: "Status",
              cell: (item: FileItem) => {
                if ("status" in item && item.status) {
                  const statusType =
                    item.status === "completed"
                      ? "success"
                      : item.status === "failed"
                      ? "error"
                      : "pending";
                  return (
                    <StatusIndicator type={statusType as any}>
                      {item.status}
                    </StatusIndicator>
                  );
                }
                return null;
              },
              sortingField: "status",
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item) => {
                const fileName = "name" in item ? item.name! : item.file_name!;
                const executionId =
                  "executionId" in item ? item.executionId : item.execution_id;
                const isDownloading = downloadingFiles.has(fileName);

                return (
                  <Button
                    variant="normal"
                    loading={isDownloading}
                    onClick={() => handleDownload(fileName, executionId)}
                    iconName="download"
                  >
                    Download
                  </Button>
                );
              },
            },
          ]}
          items={currentFiles as FileItem[]}
          loading={loading.files}
          loadingText="Loading files..."
          variant="full-page"
          stickyHeader={true}
          resizableColumns={true}
          stripedRows={true}
          empty={
            <Box textAlign="center" color="inherit">
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                {loading.files ? "Loading files..." : "No files found"}
              </Box>
              {!loading.files && !errors.length && (
                <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                  Select a migration ID to automatically load migration files
                </Box>
              )}
            </Box>
          }
          header={
            <Header
              counter={
                currentFiles.length > 0 ? `(${currentFiles.length})` : undefined
              }
            >
              Migration Files
            </Header>
          }
        />

        {/* Load to Database Button - Centered below Migration Files */}
        {currentFiles.length > 0 && selectedFiles.size > 0 && (
          <Box textAlign="center">
            <Button
              variant="primary"
              onClick={handleProceedWithSelected}
              disabled={selectedFiles.size === 0}
            >
              Load to Database ({selectedFiles.size})
            </Button>
          </Box>
        )}

        {/* ETL Progress Section */}
        {(isETLRunning || etlJobInProgress || etlJobStatus) && (
          <Container>
            <div
              style={{
                padding: "30px",
                background:
                  isETLRunning || etlJobInProgress
                    ? "#fff7e6"
                    : isETLCompleted
                    ? "#f6ffed"
                    : isETLFailed
                    ? "#fff2f0"
                    : "#fff7e6",
                borderRadius: "8px",
                border: `1px solid ${
                  isETLRunning || etlJobInProgress
                    ? "#ffd591"
                    : isETLCompleted
                    ? "#b7eb8f"
                    : isETLFailed
                    ? "#ffccc7"
                    : "#ffd591"
                }`,
              }}
            >
              <SpaceBetween direction="vertical" size="l">
                <div style={{ textAlign: "center" }}>
                  <Icon
                    name={
                      isETLCompleted
                        ? "status-positive"
                        : isETLFailed
                        ? "status-negative"
                        : "status-in-progress"
                    }
                    size="medium"
                  />
                  <h2
                    style={{
                      fontSize: "24px",
                      margin: "12px 0 8px 0",
                      color: isETLCompleted
                        ? "#52c41a"
                        : isETLFailed
                        ? "#ff4d4f"
                        : "#d46b08",
                    }}
                  >
                    {isETLCompleted
                      ? "✅ Load Complete!"
                      : isETLFailed
                      ? "❌ Load Failed"
                      : isETLRunning || etlJobInProgress
                      ? "⚡ Processing your files..."
                      : "📋 Data Load Status"}
                  </h2>
                  <p style={{ color: "#8c8c8c", margin: 0 }}>
                    {isETLCompleted
                      ? "Your files have been successfully processed and loaded into the database"
                      : isETLFailed
                      ? "The data load job encountered an error and was stopped"
                      : isETLRunning || etlJobInProgress
                      ? "Data load job is running and loading your data"
                      : "Data load job status will be displayed here"}
                  </p>
                </div>

                <ProgressBar
                  value={getDisplayProgress()}
                  description={(() => {
                    if (isETLCompleted) return "Job completed successfully";
                    if (isETLFailed) return "Job failed";
                    if (!isETLRunning && !etlJobInProgress)
                      return "Waiting for job to start";

                    const progress = getDisplayProgress();
                    if (progress === 0) return "Initializing data load job...";
                    if (progress < 30) return "Extracting data from files...";
                    if (progress < 70) return "Processing data...";
                    if (progress < 90) return "Loading data into database...";
                    if (progress < 100) return "Finalizing and indexing...";
                    return "Data load job in progress";
                  })()}
                  variant="flash"
                />

                {(() => {
                  const getFileDetails = () => {
                    if (selectedFiles.size === 0)
                      return { fileNames: ["N/A"], executionIds: ["N/A"] };

                    const fileNames: string[] = [];
                    const executionIds: string[] = [];

                    Array.from(selectedFiles).forEach((fileKey) => {
                      const migrationFile = migrationFiles.find(
                        (file) => file.file_id === fileKey
                      );
                      const fileName = migrationFile?.file_name || "Unknown";
                      const executionId = fileKey.slice(0, 8);

                      fileNames.push(fileName);
                      executionIds.push(executionId);
                    });

                    return { fileNames, executionIds };
                  };

                  const getStatus = () => {
                    if (etlJobStatus)
                      return getStatusIndicator(etlJobStatus.status);
                    if (etlJobInProgress)
                      return (
                        <StatusIndicator type="in-progress">
                          Starting
                        </StatusIndicator>
                      );
                    return (
                      <StatusIndicator type="pending">Ready</StatusIndicator>
                    );
                  };

                  const { fileNames, executionIds } = getFileDetails();

                  return (
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "center",
                        gap: "40px",
                        fontSize: "16px",
                      }}
                    >
                      <div style={{ textAlign: "center", maxWidth: "200px" }}>
                        <div
                          style={{
                            fontWeight: "600",
                            fontSize: "16px",
                            color: "#1890ff",
                            lineHeight: "1.3",
                          }}
                        >
                          {fileNames.map((name, index) => (
                            <div
                              key={index}
                              style={{
                                marginBottom:
                                  index < fileNames.length - 1 ? "4px" : "0",
                              }}
                            >
                              {name}
                            </div>
                          ))}
                        </div>
                        <div style={{ color: "#8c8c8c" }}>
                          File Name{fileNames.length > 1 ? "s" : ""}
                        </div>
                      </div>
                      <div style={{ textAlign: "center", maxWidth: "120px" }}>
                        <div
                          style={{
                            fontWeight: "600",
                            fontSize: "16px",
                            color: "#ff8c00",
                            lineHeight: "1.3",
                          }}
                        >
                          {executionIds.map((id, index) => (
                            <div
                              key={index}
                              style={{
                                marginBottom:
                                  index < executionIds.length - 1 ? "4px" : "0",
                              }}
                            >
                              {id}
                            </div>
                          ))}
                        </div>
                        <div style={{ color: "#8c8c8c" }}>
                          Execution ID{executionIds.length > 1 ? "s" : ""}
                        </div>
                      </div>
                      <div style={{ textAlign: "center" }}>
                        <div
                          style={{
                            fontWeight: "600",
                            fontSize: "20px",
                            color: "#52c41a",
                          }}
                        >
                          {getStatus()}
                        </div>
                        <div style={{ color: "#8c8c8c" }}>Status</div>
                      </div>
                    </div>
                  );
                })()}
              </SpaceBetween>
            </div>
          </Container>
        )}
      </SpaceBetween>

      {/* Confirmation Modal */}
      <Modal
        onDismiss={() => setShowConfirmModal(false)}
        visible={showConfirmModal}
        closeAriaLabel="Close modal"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="link" onClick={() => setShowConfirmModal(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleETLTrigger}
                loading={etlJobInProgress}
              >
                Load to Database
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Confirm load job details"
      >
        <SpaceBetween direction="vertical" size="m">
          <Box>
            You are about to start a data load job to process{" "}
            <strong>{selectedFiles.size}</strong> selected file(s):
          </Box>

          <Box>
            <SpaceBetween direction="vertical" size="s">
              <Box>
                <strong>Selected Files for Processing:</strong>
              </Box>
              <Box>
                <SpaceBetween direction="horizontal" size="xs">
                  {Array.from(selectedFiles).map((fileKey) => {
                    let displayText = fileKey;
                    if (inputType === "migrationid") {
                      const migrationFile = migrationFiles.find(
                        (file) => file.file_id === fileKey
                      );
                      if (migrationFile) {
                        displayText = `${
                          migrationFile.file_name
                        } (${fileKey.slice(0, 8)})`;
                      }
                    }
                    return (
                      <Box
                        key={fileKey}
                        variant="span"
                        padding={{ horizontal: "xs", vertical: "xxs" }}
                        display="inline-block"
                      >
                        {displayText}
                      </Box>
                    );
                  })}
                </SpaceBetween>
              </Box>
            </SpaceBetween>
          </Box>

          <Box variant="small" color="text-body-secondary">
            This operation may take several minutes to complete. You can monitor
            the progress in real-time.
          </Box>
        </SpaceBetween>
      </Modal>
    </Container>
  );
};

export default LoadManager;
