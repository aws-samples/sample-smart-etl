import React from "react";
import {
  Badge,
  Box,
  ColumnLayout,
  Container,
  Header,
  ProgressBar,
} from "@cloudscape-design/components";
import type { MigrationExecutions } from "../../services/codeExecutionService";

interface StatusSummaryProps {
  executions: MigrationExecutions;
}

export const StatusSummary: React.FC<StatusSummaryProps> = ({ executions }) => {
  const hasActiveExecutions = executions.running_count > 0;
  const hasRecentActivity =
    executions.completed_count > 0 || executions.failed_count > 0;

  return (
    <Container
      header={<Header variant="h2">ETL Files & Recent Activity</Header>}
    >
      <ColumnLayout columns={4} variant="text-grid">
        <div>
          <Box variant="awsui-key-label">Available ETL Files</Box>
          <Box margin={{ top: "xxs" }}>
            <Box variant="strong" fontSize="heading-m">
              {executions.total_files}
            </Box>
            <Box
              variant="small"
              color="text-body-secondary"
              margin={{ top: "xxs" }}
            >
              Ready to execute
            </Box>
          </Box>
        </div>

        <div>
          <Box variant="awsui-key-label">Currently Running</Box>
          <Box margin={{ top: "xxs" }}>
            {hasActiveExecutions ? (
              <>
                <Badge color="blue">{executions.running_count} active</Badge>
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xxs" }}
                >
                  Executions in progress
                </Box>
              </>
            ) : (
              <>
                <Box variant="strong" color="text-body-secondary">
                  None
                </Box>
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xxs" }}
                >
                  All executions idle
                </Box>
              </>
            )}
          </Box>
        </div>

        <div>
          <Box variant="awsui-key-label">Recent Completions</Box>
          <Box margin={{ top: "xxs" }}>
            {executions.completed_count > 0 ? (
              <>
                <Badge color="green">
                  {executions.completed_count} completed
                </Badge>
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xxs" }}
                >
                  Latest executions
                </Box>
              </>
            ) : (
              <>
                <Box variant="strong" color="text-body-secondary">
                  None
                </Box>
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xxs" }}
                >
                  No recent completions
                </Box>
              </>
            )}
          </Box>
        </div>

        <div>
          <Box variant="awsui-key-label">Recent Failures</Box>
          <Box margin={{ top: "xxs" }}>
            {executions.failed_count > 0 ? (
              <>
                <Badge color="red">{executions.failed_count} failed</Badge>
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xxs" }}
                >
                  Need attention
                </Box>
              </>
            ) : (
              <>
                <Badge color="green">No failures</Badge>
                <Box
                  variant="small"
                  color="text-body-secondary"
                  margin={{ top: "xxs" }}
                >
                  All recent runs successful
                </Box>
              </>
            )}
          </Box>
        </div>
      </ColumnLayout>
    </Container>
  );
};
