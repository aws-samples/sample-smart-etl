import React from "react";
import {
  Alert,
  Badge,
  Box,
  ColumnLayout,
  Container,
  Header,
  Modal,
  ProgressBar,
  SpaceBetween,
  TextContent,
} from "@cloudscape-design/components";
import type { ExecutionInfo } from "../../services/codeExecutionService";

interface ExecutionModalProps {
  execution: ExecutionInfo | null;
  visible: boolean;
  onDismiss: () => void;
}

export const ExecutionModal: React.FC<ExecutionModalProps> = ({
  execution,
  visible,
  onDismiss,
}) => {
  if (!execution) return null;

  const getStatusBadge = (status: string) => {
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
  };

  const formatDuration = (seconds: number): string => {
    if (seconds <= 0) return "Not started";

    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;

    if (minutes > 0) {
      return `${minutes} minutes ${remainingSeconds} seconds`;
    }
    return `${remainingSeconds} seconds`;
  };

  const formatTimestamp = (timestamp?: string): string => {
    if (!timestamp) return "Not available";
    return new Date(timestamp).toLocaleString();
  };

  return (
    <Modal
      size="large"
      onDismiss={onDismiss}
      visible={visible}
      header={`Execution Details: ${execution.table_name}`}
    >
      <SpaceBetween direction="vertical" size="l">
        {/* Status Overview */}
        <Container header={<Header variant="h3">Status Overview</Header>}>
          <ColumnLayout columns={3} variant="text-grid">
            <div>
              <Box variant="awsui-key-label">Current Status</Box>
              <Box margin={{ top: "xxs" }}>
                {getStatusBadge(execution.execution_status)}
              </Box>
            </div>
            <div>
              <Box variant="awsui-key-label">Progress</Box>
              <Box margin={{ top: "xxs" }}>
                <ProgressBar
                  value={execution.progress}
                  additionalInfo={`${execution.progress.toFixed(1)}%`}
                />
              </Box>
            </div>
            <div>
              <Box variant="awsui-key-label">Current Step</Box>
              <Box margin={{ top: "xxs" }}>
                <TextContent>
                  {execution.current_step || "No current step"}
                </TextContent>
              </Box>
            </div>
          </ColumnLayout>

          {execution.error_message && (
            <Box margin={{ top: "m" }}>
              <Alert type="error" header="Error Details">
                {execution.error_message}
              </Alert>
            </Box>
          )}

          {/* AI Analysis Section */}
          {execution.ai_analysis && (
            <Box margin={{ top: "m" }}>
              <Alert
                type="info"
                header={`🤖 AI Analysis (${(
                  execution.ai_analysis.confidence_score * 100
                ).toFixed(0)}% confidence)`}
              >
                <SpaceBetween direction="vertical" size="s">
                  <TextContent>
                    <strong>Root Cause:</strong>{" "}
                    {execution.ai_analysis.root_cause}
                  </TextContent>
                  {execution.ai_analysis.analyzed_at && (
                    <TextContent>
                      <Box fontSize="body-s" color="text-body-secondary">
                        Analyzed at:{" "}
                        {formatTimestamp(execution.ai_analysis.analyzed_at)}
                      </Box>
                    </TextContent>
                  )}
                </SpaceBetween>
              </Alert>
            </Box>
          )}

          {/* AI Recommendations Section */}
          {execution.failure_recommendations &&
            execution.failure_recommendations.length > 0 && (
              <Box margin={{ top: "s" }}>
                <Alert type="warning" header="💡 AI Recommendations">
                  <SpaceBetween direction="vertical" size="xs">
                    {execution.failure_recommendations.map(
                      (recommendation, index) => (
                        <TextContent key={index}>
                          <Box fontSize="body-s">• {recommendation}</Box>
                        </TextContent>
                      )
                    )}
                  </SpaceBetween>
                </Alert>
              </Box>
            )}
        </Container>

        {/* File Information */}
        <Container header={<Header variant="h3">File Information</Header>}>
          <SpaceBetween direction="vertical" size="s">
            <ColumnLayout columns={2} variant="text-grid">
              <div>
                <Box variant="awsui-key-label">ETL File</Box>
                <TextContent>{execution.file_name}</TextContent>
              </div>
              <div>
                <Box variant="awsui-key-label">Table Name</Box>
                <TextContent>{execution.table_name}</TextContent>
              </div>
            </ColumnLayout>

            <ColumnLayout columns={1} variant="text-grid">
              <div>
                <Box variant="awsui-key-label">Input Path</Box>
                <TextContent>
                  <Box fontSize="body-s">{execution.input_path}</Box>
                </TextContent>
              </div>
              <div>
                <Box variant="awsui-key-label">Output Path</Box>
                <TextContent>
                  <Box fontSize="body-s">{execution.output_path}</Box>
                </TextContent>
              </div>
            </ColumnLayout>

            {execution.log_path && (
              <div>
                <Box variant="awsui-key-label">Log Path</Box>
                <TextContent>
                  <Box fontSize="body-s">{execution.log_path}</Box>
                </TextContent>
              </div>
            )}
          </SpaceBetween>
        </Container>

        {/* Execution Metrics */}
        <Container header={<Header variant="h3">Execution Metrics</Header>}>
          <ColumnLayout columns={2} variant="text-grid">
            <div>
              <Box variant="awsui-key-label">Rows Processed</Box>
              <TextContent>
                <Box variant="strong" fontSize="heading-s">
                  {execution.rows_processed.toLocaleString()}
                </Box>
              </TextContent>
            </div>
            <div>
              <Box variant="awsui-key-label">Execution Time</Box>
              <TextContent>
                <Box variant="strong" fontSize="heading-s">
                  {formatDuration(execution.execution_time)}
                </Box>
              </TextContent>
            </div>
            <div>
              <Box variant="awsui-key-label">Started At</Box>
              <TextContent>{formatTimestamp(execution.created_at)}</TextContent>
            </div>
            <div>
              <Box variant="awsui-key-label">Last Updated</Box>
              <TextContent>{formatTimestamp(execution.updated_at)}</TextContent>
            </div>
          </ColumnLayout>
        </Container>

        {/* Execution ID */}
        {execution.execution_id && (
          <Container header={<Header variant="h3">Technical Details</Header>}>
            <div>
              <Box variant="awsui-key-label">Execution ID</Box>
              <TextContent>
                <Box fontSize="body-s">{execution.execution_id}</Box>
              </TextContent>
            </div>
          </Container>
        )}
      </SpaceBetween>
    </Modal>
  );
};
