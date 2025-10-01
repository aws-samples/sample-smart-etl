import React, { memo, useState } from "react";
import {
  Badge,
  Box,
  Button,
  Container,
  Header,
  Link,
  SpaceBetween,
  Table,
  TextContent,
} from "@cloudscape-design/components";
import type { ExecutionInfo } from "../../services/codeExecutionService";
import { codeExecutionService } from "../../services/codeExecutionService";

interface ETLFilesTableProps {
  executions: ExecutionInfo[];
  executingItems: Set<string>;
  onExecute: (execution: ExecutionInfo) => void;
  onViewDetails: (execution: ExecutionInfo) => void;
  onPreview?: (execution: ExecutionInfo) => void;
  onViewLogs?: (execution: ExecutionInfo) => void;
}

export const ETLFilesTable: React.FC<ETLFilesTableProps> = memo(
  ({
    executions,
    executingItems,
    onExecute,
    onViewDetails,
    onPreview,
    onViewLogs,
  }) => {
    const [downloadingItems, setDownloadingItems] = useState<Set<string>>(
      new Set()
    );
    const [downloadingLogs, setDownloadingLogs] = useState<Set<string>>(
      new Set()
    );

    const handleDownload = async (execution: ExecutionInfo) => {
      if (!execution.execution_id) return;

      const key = execution.execution_id;
      setDownloadingItems((prev) => new Set(prev).add(key));

      try {
        await codeExecutionService.downloadExecutionFile(
          execution.execution_id
        );
      } catch (error) {
        console.error("Download failed:", error);
        // Could show a toast notification here
      } finally {
        setDownloadingItems((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    };

    const handlePreview = (execution: ExecutionInfo) => {
      if (onPreview) {
        onPreview(execution);
      }
    };

    const handleViewLogs = (execution: ExecutionInfo) => {
      if (onViewLogs) {
        onViewLogs(execution);
      }
    };

    const handleDownloadLogs = async (execution: ExecutionInfo) => {
      if (!execution.execution_id) return;

      const key = `logs_${execution.execution_id}`;
      setDownloadingLogs((prev) => new Set(prev).add(key));

      try {
        await codeExecutionService.downloadExecutionLogFile(
          execution.execution_id
        );
      } catch (error) {
        console.error("Log download failed:", error);
        // Could show a toast notification here
      } finally {
        setDownloadingLogs((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    };
    const formatFileSize = (bytes: number): string => {
      if (bytes === 0) return "N/A";
      const k = 1024;
      const sizes = ["B", "KB", "MB", "GB"];
      const i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
    };

    const formatTimestamp = (timestamp?: string): string => {
      if (!timestamp) return "Never executed";
      return `Last run: ${new Date(timestamp).toLocaleString()}`;
    };

    return (
      <Container>
        <Table
          columnDefinitions={[
            {
              id: "file_name",
              header: "ETL File",
              cell: (item: ExecutionInfo) => (
                <Box>
                  <Box variant="strong">{item.file_name}</Box>
                  <Box variant="small" color="text-body-secondary">
                    {item.table_name} table processing
                  </Box>
                </Box>
              ),
              width: 200,
              minWidth: 160,
            },
            {
              id: "file_info",
              header: "File Information",
              cell: (item: ExecutionInfo) => (
                <SpaceBetween direction="vertical" size="xxs">
                  <Box variant="small">
                    <strong>Size:</strong>{" "}
                    {formatFileSize(item.file_info?.size || 0)}
                  </Box>
                  <Box variant="small" color="text-body-secondary">
                    Generated:{" "}
                    {item.file_info?.generated_at
                      ? new Date(
                          item.file_info.generated_at
                        ).toLocaleDateString()
                      : "Unknown"}
                  </Box>
                </SpaceBetween>
              ),
              width: 150,
              minWidth: 120,
            },
            {
              id: "last_execution",
              header: "Last Execution",
              cell: (item: ExecutionInfo) => (
                <SpaceBetween direction="vertical" size="xxs">
                  {item.execution_id ? (
                    <>
                      <Badge
                        color={
                          item.execution_status === "completed"
                            ? "green"
                            : item.execution_status === "failed"
                            ? "red"
                            : item.execution_status === "running"
                            ? "blue"
                            : "grey"
                        }
                      >
                        {item.execution_status === "completed"
                          ? "Completed"
                          : item.execution_status === "failed"
                          ? "Failed"
                          : item.execution_status === "running"
                          ? "Running"
                          : "Ready"}
                      </Badge>
                      <Box variant="small" color="text-body-secondary">
                        {formatTimestamp(item.updated_at)}
                      </Box>
                    </>
                  ) : (
                    <>
                      <Badge color="grey">Never executed</Badge>
                      <Box variant="small" color="text-body-secondary">
                        Ready for first run
                      </Box>
                    </>
                  )}
                </SpaceBetween>
              ),
              width: 140,
              minWidth: 120,
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item: ExecutionInfo) => {
                const isExecuting = executingItems.has(item.table_name);
                const isCurrentlyRunning = item.execution_status === "running";
                const isCompleted = item.execution_status === "completed";
                const isDownloading = downloadingItems.has(
                  item.execution_id || ""
                );

                return (
                  <SpaceBetween direction="vertical" size="xs">
                    <SpaceBetween direction="horizontal" size="xs">
                      <Button
                        variant="primary"
                        loading={isExecuting}
                        onClick={() => onExecute(item)}
                        disabled={isExecuting || isCurrentlyRunning}
                      >
                        Execute
                      </Button>

                      <Button
                        variant="link"
                        onClick={() => onViewDetails(item)}
                      >
                        View File
                      </Button>
                    </SpaceBetween>

                    {/* Show logs and data actions for any execution that has been attempted */}
                    {item.execution_id && (
                      <SpaceBetween direction="horizontal" size="xs">
                        <Button
                          variant="normal"
                          iconName="file-open"
                          onClick={() => handleViewLogs(item)}
                        >
                          View Logs
                        </Button>

                        {isCompleted && (
                          <Button
                            variant="normal"
                            iconName="view-full"
                            onClick={() => handlePreview(item)}
                          >
                            Preview Data
                          </Button>
                        )}
                      </SpaceBetween>
                    )}
                  </SpaceBetween>
                );
              },
              width: 180,
              minWidth: 160,
            },
          ]}
          items={executions}
          loadingText="Loading ETL files..."
          empty={
            <Box textAlign="center" padding={{ vertical: "l" }}>
              <SpaceBetween direction="vertical" size="s">
                <Box variant="strong">No ETL files available</Box>
                <TextContent>
                  Generate ETL code first to see executable files here.
                </TextContent>
              </SpaceBetween>
            </Box>
          }
          header={
            <Header variant="h3" counter={`(${executions.length})`}>
              Available ETL Files
            </Header>
          }
          trackBy="table_name"
          variant="borderless"
          wrapLines
        />
      </Container>
    );
  }
);
