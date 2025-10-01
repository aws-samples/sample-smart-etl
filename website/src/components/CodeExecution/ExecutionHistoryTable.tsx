import React, { memo } from "react";
import {
  Badge,
  Box,
  Button,
  Container,
  Header,
  Link,
  ProgressBar,
  SpaceBetween,
  Table,
  TextContent,
} from "@cloudscape-design/components";
import type { ExecutionInfo } from "../../services/codeExecutionService";

interface ExecutionHistoryTableProps {
  executions: ExecutionInfo[];
  executingItems: Set<string>;
  onRetry: (executionId: string) => void;
  onCancel: (executionId: string) => void;
  onViewDetails: (execution: ExecutionInfo) => void;
  onNavigateToLoadManager?: () => void;
}

const StatusBadge = memo(({ status }: { status: string }) => {
  switch (status.toLowerCase()) {
    case "completed":
      return <Badge color="green">Completed</Badge>;
    case "running":
      return <Badge color="blue">Running</Badge>;
    case "failed":
      return <Badge color="red">Failed</Badge>;
    case "queued":
      return <Badge color="grey">Queued</Badge>;
    default:
      return <Badge>Ready</Badge>;
  }
});

export const ExecutionHistoryTable: React.FC<ExecutionHistoryTableProps> = memo(
  ({
    executions,
    executingItems,
    onRetry,
    onCancel,
    onViewDetails,
    onNavigateToLoadManager,
  }) => {
    const formatDuration = (seconds: number): string => {
      if (seconds <= 0) return "N/A";

      const minutes = Math.floor(seconds / 60);
      const remainingSeconds = seconds % 60;

      if (minutes > 0) {
        return `${minutes}m ${remainingSeconds}s`;
      }
      return `${remainingSeconds}s`;
    };

    const formatTimestamp = (timestamp?: string): string => {
      if (!timestamp) return "N/A";
      return new Date(timestamp).toLocaleString();
    };

    // Filter to only show executions that have actually been started
    const actualExecutions = executions.filter((exec) => exec.execution_id);

    return (
      <Container>
        <Table
          columnDefinitions={[
            {
              id: "execution_id",
              header: "Execution ID",
              cell: (item: ExecutionInfo) => (
                <Box>
                  <Box variant="strong" fontSize="body-s">
                    {item.execution_id?.slice(0, 8) || "N/A"}
                  </Box>
                  <Box variant="small" color="text-body-secondary">
                    {item.table_name}
                  </Box>
                </Box>
              ),
              width: 120,
              minWidth: 100,
            },
            {
              id: "file_name",
              header: "ETL File",
              cell: (item: ExecutionInfo) => (
                <Link onFollow={() => onViewDetails(item)}>
                  {item.file_name}
                </Link>
              ),
              width: 150,
              minWidth: 120,
            },
            {
              id: "status",
              header: "Status",
              cell: (item: ExecutionInfo) => (
                <SpaceBetween direction="vertical" size="xxs">
                  <StatusBadge status={item.execution_status} />
                  {item.current_step && (
                    <Box variant="small" color="text-body-secondary">
                      {item.current_step.length > 30
                        ? `${item.current_step.substring(0, 30)}...`
                        : item.current_step}
                    </Box>
                  )}
                </SpaceBetween>
              ),
              width: 140,
              minWidth: 120,
            },
            {
              id: "progress",
              header: "Progress",
              cell: (item: ExecutionInfo) => (
                <SpaceBetween direction="vertical" size="xxs">
                  <ProgressBar
                    value={item.progress}
                    additionalInfo={`${item.progress.toFixed(0)}%`}
                  />
                  {item.error_message && (
                    <Box variant="small" color="text-status-error">
                      {item.error_message.length > 35
                        ? `${item.error_message.substring(0, 35)}...`
                        : item.error_message}
                    </Box>
                  )}
                </SpaceBetween>
              ),
              width: 160,
              minWidth: 140,
            },
            {
              id: "metrics",
              header: "Results",
              cell: (item: ExecutionInfo) => (
                <SpaceBetween direction="vertical" size="xxs">
                  <Box variant="small">
                    <strong>Rows:</strong>{" "}
                    {item.rows_processed.toLocaleString()}
                  </Box>
                  <Box variant="small">
                    <strong>Time:</strong> {formatDuration(item.execution_time)}
                  </Box>
                </SpaceBetween>
              ),
              width: 100,
              minWidth: 80,
            },
            {
              id: "timing",
              header: "Started",
              cell: (item: ExecutionInfo) => (
                <Box variant="small">{formatTimestamp(item.created_at)}</Box>
              ),
              width: 140,
              minWidth: 120,
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item: ExecutionInfo) => {
                const canRetry =
                  item.execution_status === "failed" && item.execution_id;
                const canCancel =
                  item.execution_status === "running" && item.execution_id;
                const isActionPending = executingItems.has(
                  item.execution_id || ""
                );

                return (
                  <SpaceBetween direction="horizontal" size="xs">
                    {canCancel && (
                      <Button
                        variant="normal"
                        iconName="close"
                        loading={isActionPending}
                        onClick={() => onCancel(item.execution_id!)}
                        disabled={isActionPending}
                      >
                        Cancel
                      </Button>
                    )}

                    {canRetry && (
                      <Button
                        variant="normal"
                        loading={isActionPending}
                        onClick={() => onRetry(item.execution_id!)}
                        disabled={isActionPending}
                      >
                        Retry
                      </Button>
                    )}

                    <Button variant="link" onClick={() => onViewDetails(item)}>
                      Details
                    </Button>
                  </SpaceBetween>
                );
              },
              width: 120,
              minWidth: 100,
            },
          ]}
          items={actualExecutions}
          loadingText="Loading execution history..."
          empty={
            <Box textAlign="center" padding={{ vertical: "l" }}>
              <SpaceBetween direction="vertical" size="s">
                <Box variant="strong">No executions yet</Box>
                <TextContent>
                  Execute ETL files above to see execution history here.
                </TextContent>
              </SpaceBetween>
            </Box>
          }
          header={
            <Header
              variant="h3"
              counter={`(${actualExecutions.length})`}
              actions={
                onNavigateToLoadManager && (
                  <Button
                    variant="primary"
                    onClick={onNavigateToLoadManager}
                    iconName="external"
                  >
                    Go to Load Manager
                  </Button>
                )
              }
            >
              Execution History & Status
            </Header>
          }
          trackBy="execution_id"
          variant="borderless"
          wrapLines
        />
      </Container>
    );
  }
);
