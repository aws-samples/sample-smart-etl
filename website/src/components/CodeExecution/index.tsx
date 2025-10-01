import React, { useCallback, useEffect, useState } from "react";
import { useParams, useNavigate } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  Container,
  Header,
  SpaceBetween,
  Spinner,
  Badge,
  ProgressBar,
  Icon,
  Cards,
  Modal,
  Table,
  TextContent,
} from "@cloudscape-design/components";

import { ETLFilesTable } from "./ETLFilesTable";
import { ExecutionHistoryTable } from "./ExecutionHistoryTable";
import { ExecutionModal } from "./ExecutionModal";
import { StatusSummary } from "./StatusSummary";
import { useExecutionData } from "./hooks/useExecutionData";
import { useExecutionActions } from "./hooks/useExecutionActions";
import type {
  ExecutionInfo,
  ExecutionPreviewResponse,
  ExecutionLogsResponse,
} from "../../services/codeExecutionService";
import { codeExecutionService } from "../../services/codeExecutionService";

interface CodeExecutionProps {
  onExecutionComplete?: () => void;
}

const CodeExecution: React.FC<CodeExecutionProps> = ({
  onExecutionComplete,
}) => {
  const { migrationId } = useParams<{ migrationId: string }>();
  const navigate = useNavigate();
  const [selectedExecution, setSelectedExecution] =
    useState<ExecutionInfo | null>(null);
  const [showModal, setShowModal] = useState(false);
  const [previewData, setPreviewData] =
    useState<ExecutionPreviewResponse | null>(null);
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [logsData, setLogsData] = useState<ExecutionLogsResponse | null>(null);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [logsLoading, setLogsLoading] = useState(false);

  // Custom hooks for data management and actions
  const { executions, loading, error, refresh } = useExecutionData(migrationId);
  const { executeItem, retryItem, cancelItem, executingItems } =
    useExecutionActions();

  // Auto-refresh every 2 seconds for running executions or when executing items exist
  useEffect(() => {
    const shouldPoll =
      (executions && executions.running_count > 0) || executingItems.size > 0;

    if (!shouldPoll) return;

    const interval = setInterval(() => {
      console.log("🔄 Auto-refreshing execution status...");
      refresh();
    }, 2000);

    return () => clearInterval(interval);
  }, [executions?.running_count, executingItems.size, refresh]);

  const handleViewDetails = useCallback((execution: ExecutionInfo) => {
    setSelectedExecution(execution);
    setShowModal(true);
  }, []);

  const handleCloseModal = useCallback(() => {
    setShowModal(false);
    setSelectedExecution(null);
  }, []);

  const handlePreview = useCallback(async (execution: ExecutionInfo) => {
    if (!execution.execution_id) return;

    setPreviewLoading(true);
    try {
      const preview = await codeExecutionService.getExecutionPreview(
        execution.execution_id
      );
      setPreviewData(preview);
      setShowPreviewModal(true);
    } catch (error) {
      console.error("Failed to load preview:", error);
      // Could show a toast notification here
    } finally {
      setPreviewLoading(false);
    }
  }, []);

  const handleClosePreviewModal = useCallback(() => {
    setShowPreviewModal(false);
    setPreviewData(null);
  }, []);

  const handleViewLogs = useCallback(async (execution: ExecutionInfo) => {
    if (!execution.execution_id) return;

    setLogsLoading(true);
    try {
      const logs = await codeExecutionService.getExecutionLogs(
        execution.execution_id
      );
      setLogsData(logs);
      setShowLogsModal(true);
    } catch (error) {
      console.error("Failed to load logs:", error);
      // Could show a toast notification here
    } finally {
      setLogsLoading(false);
    }
  }, []);

  const handleCloseLogsModal = useCallback(() => {
    setShowLogsModal(false);
    setLogsData(null);
  }, []);

  const handleExecuteAll = useCallback(async () => {
    if (!executions || !migrationId) return;

    const readyItems = executions.executions.filter((e) => e.can_execute);
    for (const item of readyItems) {
      await executeItem(migrationId, item);
    }

    // Trigger completion callback if all executions are done
    if (onExecutionComplete && readyItems.length > 0) {
      setTimeout(onExecutionComplete, 1000);
    }
  }, [executions, migrationId, executeItem, onExecutionComplete]);

  const handleNavigateToLoadManager = useCallback(() => {
    navigate("/load-manager");
  }, [navigate]);

  // Get execution states
  const isExecuting =
    executingItems.size > 0 || (executions && executions.running_count > 0);
  const hasReadyFiles =
    executions && executions.executions.some((e) => e.can_execute);
  const hasCompletedFiles =
    executions &&
    executions.executions.some((e) => e.execution_status === "completed");
  const allCompleted =
    executions &&
    executions.total_files > 0 &&
    executions.completed_count === executions.total_files;

  // Loading state
  if (loading) {
    return (
      <Container>
        <Box textAlign="center" padding="xl">
          <SpaceBetween direction="vertical" size="m">
            <Spinner size="large" />
            <Box variant="h3" color="text-body-secondary">
              Loading execution environment...
            </Box>
          </SpaceBetween>
        </Box>
      </Container>
    );
  }

  // Error state
  if (error) {
    return (
      <Container>
        <Alert
          type="error"
          header="Execution Environment Error"
          action={<Button onClick={refresh}>Try Again</Button>}
        >
          {error}
        </Alert>
      </Container>
    );
  }

  // Empty state
  if (!executions || executions.total_files === 0) {
    return (
      <Container>
        <SpaceBetween direction="vertical" size="xl">
          {/* Hero Section for Empty State */}
          <div
            style={{
              textAlign: "center",
              padding: "40px 20px",
              background: "linear-gradient(135deg, #ff7a45 0%, #ff6b35 100%)",
              borderRadius: "12px",
              color: "white",
            }}
          >
            <div style={{ maxWidth: "600px", margin: "0 auto" }}>
              <h1
                style={{
                  fontSize: "32px",
                  fontWeight: "700",
                  margin: "0 0 12px 0",
                  textShadow: "0 2px 4px rgba(0,0,0,0.1)",
                }}
              >
                🚀 ETL Code Execution
              </h1>
              <p
                style={{
                  fontSize: "18px",
                  margin: "0 0 30px 0",
                  opacity: 0.9,
                  lineHeight: "1.5",
                }}
              >
                Execute your generated Python ETL code and monitor real-time
                progress
              </p>
            </div>
          </div>

          <Container>
            <div
              style={{
                textAlign: "center",
                padding: "60px 20px",
                color: "#8c8c8c",
              }}
            >
              <Icon name="file" size="large" />
              <h3 style={{ margin: "16px 0 8px 0" }}>
                No Executable Files Found
              </h3>
              <p style={{ margin: 0 }}>
                Complete the code generation step first to create ETL files
                ready for execution
              </p>
            </div>
          </Container>
        </SpaceBetween>
      </Container>
    );
  }

  return (
    <Container>
      <SpaceBetween direction="vertical" size="xl">
        {/* Hero Section - Compact Status-focused */}
        <div
          style={{
            padding: "24px 32px",
            background: allCompleted
              ? "linear-gradient(135deg, #52c41a 0%, #73d13d 100%)" // Green when all complete
              : isExecuting
              ? "linear-gradient(135deg, #fa8c16 0%, #ffa940 100%)" // Orange when executing
              : "linear-gradient(135deg, #722ed1 0%, #9254de 100%)", // Purple when ready
            borderRadius: "12px",
            color: "white",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              maxWidth: "1000px",
              margin: "0 auto",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "20px" }}>
              <div>
                <h2
                  style={{
                    fontSize: "22px",
                    fontWeight: "600",
                    margin: "0 0 6px 0",
                    textShadow: "0 1px 2px rgba(0,0,0,0.1)",
                  }}
                >
                  {allCompleted
                    ? "✅ Execution Complete"
                    : isExecuting
                    ? "⚡ Executing ETL Code..."
                    : "🚀 ETL Execution"}
                </h2>
                <p
                  style={{
                    fontSize: "15px",
                    margin: 0,
                    opacity: 0.9,
                  }}
                >
                  {allCompleted
                    ? `${executions.completed_count}/${executions.total_files} files completed successfully`
                    : isExecuting
                    ? `${executions.running_count} running, ${executions.completed_count} completed`
                    : `${executions.total_files} files ready for execution`}
                </p>
              </div>

              {/* Quick Stats */}
              <div
                style={{
                  display: "flex",
                  gap: "24px",
                  fontSize: "14px",
                  opacity: 0.9,
                }}
              >
                <div style={{ textAlign: "center" }}>
                  <div style={{ fontSize: "20px", fontWeight: "600" }}>
                    {executions.total_files}
                  </div>
                  <div>Total</div>
                </div>
                {isExecuting && (
                  <div style={{ textAlign: "center" }}>
                    <div style={{ fontSize: "20px", fontWeight: "600" }}>
                      {executions.running_count}
                    </div>
                    <div>Running</div>
                  </div>
                )}
                <div style={{ textAlign: "center" }}>
                  <div style={{ fontSize: "20px", fontWeight: "600" }}>
                    {executions.completed_count}
                  </div>
                  <div>Done</div>
                </div>
              </div>
            </div>

            <SpaceBetween direction="horizontal" size="s">
              {hasReadyFiles && !isExecuting && (
                <Button
                  variant="primary"
                  onClick={handleExecuteAll}
                  iconName="play"
                >
                  Execute All
                </Button>
              )}

              <Button variant="normal" onClick={refresh} iconName="refresh">
                Refresh
              </Button>
            </SpaceBetween>
          </div>
        </div>

        {/* Progress Section - Only show when executing */}
        {isExecuting && (
          <Container>
            <div
              style={{
                padding: "30px",
                background: "#fff7e6",
                borderRadius: "8px",
                border: "1px solid #ffd591",
              }}
            >
              <SpaceBetween direction="vertical" size="l">
                <div style={{ textAlign: "center" }}>
                  <Icon name="status-in-progress" size="medium" />
                  <h2
                    style={{
                      fontSize: "24px",
                      margin: "12px 0 8px 0",
                      color: "#d46b08",
                    }}
                  >
                    ⚡ Executing ETL processes...
                  </h2>
                  <p style={{ color: "#8c8c8c", margin: 0 }}>
                    Your ETL code is processing data transformations
                  </p>
                </div>

                <ProgressBar
                  value={Math.round(
                    (executions.completed_count / executions.total_files) * 100
                  )}
                  description={`${executions.completed_count} of ${executions.total_files} files completed`}
                  variant="flash"
                />

                <div
                  style={{
                    display: "flex",
                    justifyContent: "center",
                    gap: "40px",
                    fontSize: "16px",
                  }}
                >
                  <div style={{ textAlign: "center" }}>
                    <div
                      style={{
                        fontWeight: "600",
                        fontSize: "20px",
                        color: "#1890ff",
                      }}
                    >
                      {Math.round(
                        (executions.completed_count / executions.total_files) *
                          100
                      )}
                      %
                    </div>
                    <div style={{ color: "#8c8c8c" }}>Complete</div>
                  </div>
                  <div style={{ textAlign: "center" }}>
                    <div
                      style={{
                        fontWeight: "600",
                        fontSize: "20px",
                        color: "#fa8c16",
                      }}
                    >
                      {executions.running_count}
                    </div>
                    <div style={{ color: "#8c8c8c" }}>Running</div>
                  </div>
                  <div style={{ textAlign: "center" }}>
                    <div
                      style={{
                        fontWeight: "600",
                        fontSize: "20px",
                        color: "#52c41a",
                      }}
                    >
                      {executions.completed_count}
                    </div>
                    <div style={{ color: "#8c8c8c" }}>Completed</div>
                  </div>
                </div>
              </SpaceBetween>
            </div>
          </Container>
        )}

        {/* Quick Status Cards */}
        <Cards
          ariaLabels={{
            itemSelectionLabel: () => "",
            selectionGroupLabel: "Execution metrics",
          }}
          cardDefinition={{
            header: (item: any) => item.title,
            sections: [
              {
                id: "value",
                content: (item: any) => (
                  <Box textAlign="center">
                    <Box variant="h1" color={item.color}>
                      {item.value}
                    </Box>
                  </Box>
                ),
              },
            ],
          }}
          cardsPerRow={[{ cards: 1 }, { minWidth: 500, cards: 4 }]}
          items={[
            {
              title: "Total Files",
              value: executions.total_files,
              color: "text-status-info",
            },
            {
              title: "Ready",
              value: executions.executions.filter((e) => e.can_execute).length,
              color: "text-status-info",
            },
            {
              title: "Running",
              value: executions.running_count,
              color: "text-status-warning",
            },
            {
              title: "Completed",
              value: executions.completed_count,
              color: "text-status-success",
            },
          ]}
        />

        {/* ETL Files Table - Enhanced styling */}
        <Container
          header={
            <Header variant="h2">
              📁 ETL Files ({executions.total_files})
            </Header>
          }
        >
          <ETLFilesTable
            executions={executions.executions}
            executingItems={executingItems}
            onExecute={(item) => executeItem(migrationId!, item)}
            onViewDetails={handleViewDetails}
            onPreview={handlePreview}
            onViewLogs={handleViewLogs}
          />
        </Container>

        {/* Execution History - Enhanced styling */}
        {((executions.execution_history &&
          executions.execution_history.length > 0) ||
          hasCompletedFiles) && (
          <Container
            header={<Header variant="h2">📊 Execution History</Header>}
          >
            <ExecutionHistoryTable
              executions={executions.execution_history || executions.executions}
              executingItems={executingItems}
              onRetry={(executionId) => retryItem(executionId)}
              onCancel={(executionId) => cancelItem(executionId)}
              onViewDetails={handleViewDetails}
              onNavigateToLoadManager={handleNavigateToLoadManager}
            />
          </Container>
        )}

        {/* Execution Details Modal */}
        <ExecutionModal
          execution={selectedExecution}
          visible={showModal}
          onDismiss={handleCloseModal}
        />

        {/* Preview Modal */}
        <Modal
          visible={showPreviewModal}
          onDismiss={handleClosePreviewModal}
          header="Data Preview"
          size="large"
          footer={
            previewData && (
              <SpaceBetween direction="horizontal" size="xs">
                <Button
                  variant="primary"
                  iconName="download"
                  onClick={async () => {
                    if (previewData.execution_id) {
                      try {
                        await codeExecutionService.downloadExecutionFile(
                          previewData.execution_id
                        );
                      } catch (error) {
                        console.error("Failed to download CSV file:", error);
                      }
                    }
                  }}
                >
                  Download CSV
                </Button>
                <Button variant="link" onClick={handleClosePreviewModal}>
                  Close
                </Button>
              </SpaceBetween>
            )
          }
        >
          {previewLoading ? (
            <Box textAlign="center" padding="l">
              <SpaceBetween direction="vertical" size="s">
                <Spinner size="large" />
                <Box variant="h3">Loading preview...</Box>
              </SpaceBetween>
            </Box>
          ) : previewData ? (
            <SpaceBetween direction="vertical" size="l">
              {/* Preview Header */}
              <Box>
                <SpaceBetween direction="horizontal" size="l">
                  <div>
                    <Box variant="h2">
                      {previewData.table_name} Data Preview
                    </Box>
                    <Box variant="small" color="text-body-secondary">
                      Status: <Badge color="green">Completed</Badge>
                    </Box>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <Box variant="small" color="text-body-secondary">
                      <strong>Processing Time:</strong>{" "}
                      {previewData.execution_stats.execution_time_seconds}s
                      <br />
                      <strong>Rows Processed:</strong>{" "}
                      {previewData.execution_stats.rows_processed.toLocaleString()}
                      <br />
                      <strong>File Size:</strong>{" "}
                      {Math.round(
                        previewData.execution_stats.output_file_size / 1024
                      )}{" "}
                      KB ({previewData.preview_data.total_columns} columns)
                    </Box>
                  </div>
                </SpaceBetween>
              </Box>

              {/* CSV Preview Content */}
              <Table
                columnDefinitions={previewData.preview_data.columns.map(
                  (col: any, index: number) => ({
                    id: col.name || `col_${index}`,
                    header: col.name || `Column ${index + 1}`,
                    cell: (item: any) => item[col.name] || "",
                    width: 150,
                  })
                )}
                items={previewData.preview_data.sample_data || []}
                loadingText="Loading preview data..."
                empty={
                  <Box textAlign="center" padding="l">
                    <TextContent>
                      <p>No preview data available</p>
                    </TextContent>
                  </Box>
                }
                header={
                  <Header
                    variant="h3"
                    counter={`(${previewData.preview_data.preview_rows} of ${previewData.preview_data.total_rows})`}
                  >
                    CSV Data Content
                  </Header>
                }
                pagination={false}
                variant="borderless"
                wrapLines
              />

              {/* Preview Footer Info */}
              <Box
                variant="small"
                color="text-body-secondary"
                textAlign="center"
              >
                Output file: {previewData.output_path}
                {previewData.preview_data.has_more_data && (
                  <span>
                    {" "}
                    • Showing first {previewData.preview_data.preview_rows} rows
                    of {previewData.preview_data.total_rows} total rows
                  </span>
                )}
              </Box>
            </SpaceBetween>
          ) : (
            <Box textAlign="center" padding="l">
              <TextContent>
                <p>No preview data available</p>
              </TextContent>
            </Box>
          )}
        </Modal>

        {/* Logs Modal */}
        <Modal
          visible={showLogsModal}
          onDismiss={handleCloseLogsModal}
          header="Execution Logs"
          size="large"
          footer={
            logsData && (
              <SpaceBetween direction="horizontal" size="xs">
                <Button
                  variant="primary"
                  iconName="download"
                  onClick={async () => {
                    if (logsData.execution_id) {
                      try {
                        await codeExecutionService.downloadExecutionLogFile(
                          logsData.execution_id
                        );
                      } catch (error) {
                        console.error("Failed to download log file:", error);
                      }
                    }
                  }}
                >
                  Download Logs
                </Button>
                <Button variant="link" onClick={handleCloseLogsModal}>
                  Close
                </Button>
              </SpaceBetween>
            )
          }
        >
          {logsLoading ? (
            <Box textAlign="center" padding="l">
              <SpaceBetween direction="vertical" size="s">
                <Spinner size="large" />
                <Box variant="h3">Loading logs...</Box>
              </SpaceBetween>
            </Box>
          ) : logsData ? (
            <SpaceBetween direction="vertical" size="l">
              {/* Logs Header */}
              <Box>
                <SpaceBetween direction="horizontal" size="l">
                  <div>
                    <Box variant="h2">{logsData.table_name} Execution Log</Box>
                    <Box variant="small" color="text-body-secondary">
                      Status:{" "}
                      <Badge
                        color={
                          logsData.execution_info.status === "completed"
                            ? "green"
                            : logsData.execution_info.status === "failed"
                            ? "red"
                            : logsData.execution_info.status === "running"
                            ? "blue"
                            : "grey"
                        }
                      >
                        {logsData.execution_info.status}
                      </Badge>
                    </Box>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <Box variant="small" color="text-body-secondary">
                      <strong>Processing Time:</strong>{" "}
                      {logsData.execution_info.processing_time_seconds}s<br />
                      <strong>Rows Processed:</strong>{" "}
                      {logsData.execution_info.rows_processed.toLocaleString()}
                      <br />
                      <strong>Log Size:</strong>{" "}
                      {Math.round(logsData.log_info.file_size_bytes / 1024)} KB
                      ({logsData.log_info.line_count} lines)
                    </Box>
                  </div>
                </SpaceBetween>
              </Box>

              {/* Log Content */}
              <Container>
                <Box>
                  <Header variant="h3">Execution Log Content</Header>
                </Box>
                <div
                  style={{
                    backgroundColor: "#232f3e",
                    color: "#ffffff",
                    padding: "16px",
                    borderRadius: "4px",
                    fontFamily: 'Monaco, Menlo, "Ubuntu Mono", monospace',
                    fontSize: "13px",
                    lineHeight: "1.4",
                    whiteSpace: "pre-wrap",
                    wordBreak: "break-word",
                    maxHeight: "400px",
                    overflowY: "auto",
                    border: "1px solid #414d5c",
                  }}
                >
                  {logsData.log_content || "No log content available"}
                </div>
              </Container>

              {/* Log Footer Info */}
              <Box
                variant="small"
                color="text-body-secondary"
                textAlign="center"
              >
                Log file: {logsData.log_path}
                {logsData.log_info.last_modified && (
                  <span>
                    {" "}
                    • Last modified:{" "}
                    {new Date(logsData.log_info.last_modified).toLocaleString()}
                  </span>
                )}
              </Box>
            </SpaceBetween>
          ) : (
            <Box textAlign="center" padding="l">
              <TextContent>
                <p>No log data available</p>
              </TextContent>
            </Box>
          )}
        </Modal>
      </SpaceBetween>
    </Container>
  );
};

export default CodeExecution;
