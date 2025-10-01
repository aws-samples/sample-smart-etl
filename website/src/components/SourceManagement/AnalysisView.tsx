import {
  Badge,
  Box,
  ColumnLayout,
  Container,
  Header,
  ProgressBar,
  SpaceBetween,
  StatusIndicator,
  Table,
  Tabs,
} from "@cloudscape-design/components";
import React from "react";
import { AnalysisResult, QualityIssue } from "../../types/source";

interface AnalysisViewProps {
  analysis: AnalysisResult;
}

const DataPreview: React.FC<{ sampleData: any[] }> = ({ sampleData }) => {
  if (!sampleData || sampleData.length === 0) {
    return (
      <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
        No sample data available
      </Box>
    );
  }

  const columns = Object.keys(sampleData[0]).map((key) => ({
    id: key,
    header: key,
    cell: (item: any) => item[key] || "",
  }));

  return (
    <Container
      header={
        <Header variant="h2" description="First 10 rows of the file">
          Data Preview
        </Header>
      }
    >
      <Table
        columnDefinitions={columns}
        items={sampleData}
        variant="embedded"
      />
    </Container>
  );
};

const AnalysisView: React.FC<AnalysisViewProps> = ({ analysis }) => {
  const getQualityScoreColor = (score: number) => {
    if (score >= 90) return "success" as const;
    if (score >= 70) return "info" as const;
    return "error" as const;
  };

  const getSeverityType = (severity: string): "error" | "warning" | "info" => {
    switch (severity) {
      case "high":
        return "error";
      case "medium":
        return "warning";
      case "low":
        return "info";
      default:
        return "info";
    }
  };

  return (
    <Tabs
      tabs={[
        {
          id: "quality",
          label: "Quality Analysis",
          content: (
            <SpaceBetween size="l">
              <Container
                header={
                  <Header
                    variant="h2"
                    description="Overview of data quality metrics"
                  >
                    Data Quality Overview
                  </Header>
                }
              >
                <ColumnLayout columns={4} variant="text-grid">
                  <div>
                    <Box variant="awsui-key-label">Overall Score</Box>
                    <ProgressBar
                      value={analysis.analysis.data_quality.overall_score}
                      label={`${analysis.analysis.data_quality.overall_score.toFixed(
                        1
                      )}%`}
                    />
                  </div>
                  <div>
                    <Box variant="awsui-key-label">Completeness</Box>
                    <ProgressBar
                      value={analysis.analysis.data_quality.completeness}
                      label={`${analysis.analysis.data_quality.completeness.toFixed(
                        1
                      )}%`}
                    />
                  </div>
                  <div>
                    <Box variant="awsui-key-label">Consistency</Box>
                    <ProgressBar
                      value={analysis.analysis.data_quality.consistency}
                      label={`${analysis.analysis.data_quality.consistency.toFixed(
                        1
                      )}%`}
                    />
                  </div>
                  <div>
                    <Box variant="awsui-key-label">Accuracy</Box>
                    <ProgressBar
                      value={analysis.analysis.data_quality.accuracy}
                      label={`${analysis.analysis.data_quality.accuracy.toFixed(
                        1
                      )}%`}
                    />
                  </div>
                </ColumnLayout>
              </Container>

              <Container
                header={
                  <Header
                    variant="h2"
                    description="Detailed analysis of each column"
                  >
                    Column Analysis
                  </Header>
                }
              >
                <Table
                  columnDefinitions={[
                    {
                      id: "name",
                      header: "Column Name",
                      cell: (item) => item.name,
                    },
                    {
                      id: "data_type",
                      header: "Data Type",
                      cell: (item) => item.data_type,
                    },
                    {
                      id: "null_count",
                      header: "Null Values",
                      cell: (item) => item.null_count,
                    },
                    {
                      id: "unique_count",
                      header: "Unique Values",
                      cell: (item) => item.unique_count,
                    },
                    {
                      id: "quality_issues",
                      header: "Quality Issues",
                      cell: (item) => {
                        if (item.quality_issues.length === 0) {
                          return (
                            <StatusIndicator type="success">
                              No issues
                            </StatusIndicator>
                          );
                        }
                        return (
                          <Badge color="red">
                            {item.quality_issues.length} issues
                          </Badge>
                        );
                      },
                    },
                  ]}
                  items={analysis.analysis.columns}
                />
              </Container>

              <Container
                header={
                  <Header
                    variant="h2"
                    description="Summary of data quality issues"
                  >
                    Quality Issues Summary
                  </Header>
                }
              >
                <SpaceBetween size="m">
                  {analysis.analysis.columns
                    .filter((column) => column.quality_issues.length > 0)
                    .map((column) => (
                      <Container
                        key={column.column_id}
                        header={
                          <Header variant="h3">
                            {column.name} ({column.quality_issues.length}{" "}
                            issues)
                          </Header>
                        }
                      >
                        <Table
                          columnDefinitions={[
                            {
                              id: "issue_type",
                              header: "Issue Type",
                              cell: (issue: QualityIssue) =>
                                issue.issue_type.replace("_", " "),
                            },
                            {
                              id: "description",
                              header: "Description",
                              cell: (issue: QualityIssue) => issue.description,
                            },
                            {
                              id: "severity",
                              header: "Severity",
                              cell: (issue: QualityIssue) => (
                                <StatusIndicator
                                  type={getSeverityType(issue.severity)}
                                >
                                  {issue.severity.toUpperCase()}
                                </StatusIndicator>
                              ),
                            },
                            {
                              id: "affected_rows",
                              header: "Affected Rows",
                              cell: (issue: QualityIssue) =>
                                issue.affected_rows,
                            },
                            {
                              id: "sample_values",
                              header: "Sample Values",
                              cell: (issue: QualityIssue) =>
                                issue.sample_values.join(", "),
                            },
                          ]}
                          items={column.quality_issues}
                          variant="embedded"
                        />
                      </Container>
                    ))}

                  {analysis.analysis.columns.every(
                    (column) => column.quality_issues.length === 0
                  ) && (
                    <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                      <StatusIndicator type="success">
                        No quality issues detected
                      </StatusIndicator>
                    </Box>
                  )}
                </SpaceBetween>
              </Container>
            </SpaceBetween>
          ),
        },
        {
          id: "preview",
          label: "Data Preview",
          content: (
            <DataPreview sampleData={analysis.analysis.sample_data || []} />
          ),
        },
      ]}
    />
  );
};

export default AnalysisView;
