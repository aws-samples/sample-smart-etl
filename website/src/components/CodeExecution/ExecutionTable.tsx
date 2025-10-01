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

interface ExecutionTableProps {
  executions: ExecutionInfo[];
  executingItems: Set<string>;
  onExecute: (execution: ExecutionInfo) => void;
  onRetry: (executionId: string) => void;
  onViewDetails: (execution: ExecutionInfo) => void;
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

const ExecutionActions = memo(
  ({
    execution,
    isExecuting,
    onExecute,
    onRetry,
    onViewDetails,
  }: {
    execution: ExecutionInfo;
    isExecuting: boolean;
    onExecute: () => void;
    onRetry: () => void;
    onViewDetails: () => void;
  }) => {
    const status = execution.execution_status.toLowerCase();

    // Always show execute button + status-specific actions
    return (
      <SpaceBetween direction="horizontal" size="xs">
        {/* Primary Action: Always allow new execution */}
        <Button
          variant="primary"
          loading={isExecuting}
          onClick={onExecute}
          disabled={isExecuting || status === "running"}
        >
          {!execution.execution_id ? "Execute" : "Run Again"}
        </Button>

        {/* Secondary Action: Retry failed executions */}
        {status === "failed" && execution.execution_id && (
          <Button
            variant="normal"
            loading={isExecuting}
            onClick={onRetry}
            disabled={isExecuting}
          >
            Retry
          </Button>
        )}

        {/* Details always available */}
        <Button variant="link" onClick={onViewDetails}>
          Details
        </Button>
      </SpaceBetween>
    );
  }
);

export const ExecutionTable: React.FC<ExecutionTableProps> = memo(
  ({ executions, executingItems, onExecute, onRetry, onViewDetails }) => {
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
      return new Date(timestamp).toLocaleTimeString();
    };

    return (
      <Container>
        <Table
          columnDefinitions={[
            {
              id: "table_name",
              header: "Table",
              cell: (item: ExecutionInfo) => (
                <Box>
                  <Box variant="strong">{item.table_name}</Box>
                  <Box variant="small" color="text-body-secondary">
                    {item.execution_id ? (
                      <>
                        {formatTimestamp(item.updated_at)}
                        {item.execution_id !== item.table_name && (
                          <> • Run #{item.execution_id.slice(0, 8)}</>
                        )}
                      </>
                    ) : (
                      "Ready to execute"
                    )}
                  </Box>
                </Box>
              ),
              width: 160,
              minWidth: 120,
            },
            {
              id: "file_name",
              header: "ETL File",
              cell: (item: ExecutionInfo) => (
                <Link onFollow={() => onViewDetails(item)}>
                  {item.file_name}
                </Link>
              ),
              width: 180,
              minWidth: 150,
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
                      {item.error_message.length > 40
                        ? `${item.error_message.substring(0, 40)}...`
                        : item.error_message}
                    </Box>
                  )}
                </SpaceBetween>
              ),
              width: 180,
              minWidth: 150,
            },
            {
              id: "metrics",
              header: "Metrics",
              cell: (item: ExecutionInfo) => (
                <SpaceBetween direction="vertical" size="xxs">
                  <Box variant="small">
                    <strong>Rows:</strong>{" "}
                    {item.rows_processed.toLocaleString()}
                  </Box>
                  <Box variant="small">
                    <strong>Time:</strong> {formatDuration(item.execution_time)}
                  </Box>
                  <Box variant="small" color="text-body-secondary">
                    {formatTimestamp(item.updated_at)}
                  </Box>
                </SpaceBetween>
              ),
              width: 120,
              minWidth: 100,
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item: ExecutionInfo) => (
                <ExecutionActions
                  execution={item}
                  isExecuting={executingItems.has(item.table_name)}
                  onExecute={() => onExecute(item)}
                  onRetry={() => onRetry(item.execution_id!)}
                  onViewDetails={() => onViewDetails(item)}
                />
              ),
              width: 120,
              minWidth: 100,
            },
          ]}
          items={executions}
          loadingText="Loading executions..."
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
              ETL Executions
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
