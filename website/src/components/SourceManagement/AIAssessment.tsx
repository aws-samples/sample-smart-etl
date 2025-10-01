import {
  Alert,
  Badge,
  Box,
  Button,
  ColumnLayout,
  Container,
  FormField,
  Header,
  ProgressBar,
  SpaceBetween,
  Spinner,
  StatusIndicator,
  Table,
  Textarea,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { sourceDataService } from "../../services/sourceDataService";

interface AIAssessmentProps {
  migrationId: string;
}

interface AIAnalysisResult {
  overall_score: number;
  compatibility_level: string;
  critical_issues: Array<{
    issue: string;
    impact: string;
    affected_tables: string[];
    recommendation: string;
  }>;
  data_quality_concerns: Array<{
    concern: string;
    severity: string;
    affected_fields: string[];
    suggestion: string;
  }>;
  missing_requirements: Array<{
    requirement: string;
    target_field: string;
    criticality: string;
    workaround: string;
  }>;
  transformation_complexity: {
    level: string;
    main_challenges: string[];
    estimated_effort: string;
  };
  recommendations: Array<{
    priority: string;
    action: string;
    rationale: string;
  }>;
  summary: string;
  created_at?: string;
  user_context?: string;
}

const AIAssessment: React.FC<AIAssessmentProps> = ({ migrationId }) => {
  const [userContext, setUserContext] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisResult, setAnalysisResult] = useState<AIAnalysisResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);

  // Load existing analysis on component mount
  useEffect(() => {
    loadExistingAnalysis();
  }, [migrationId]);

  const loadExistingAnalysis = async () => {
    try {
      const result = await sourceDataService.getAIAnalysis(migrationId);
      setAnalysisResult(result);
      if (result.user_context) {
        setUserContext(result.user_context);
      }
    } catch (err) {
      // No existing analysis found, that's fine
      console.log("No existing AI analysis found");
    }
  };

  const handleStartAnalysis = async () => {
    if (analyzing) return;

    setAnalyzing(true);
    setError(null);

    try {
      // Start AI analysis
      const response = await sourceDataService.startAIAnalysis(migrationId, userContext);
      setJobId(response.job_id);

      // Poll for completion
      const pollInterval = setInterval(async () => {
        try {
          const status = await sourceDataService.getAIAnalysisStatus(response.job_id);
          
          if (status.status === 'COMPLETED') {
            clearInterval(pollInterval);
            // Load the analysis result
            await loadExistingAnalysis();
            setAnalyzing(false);
            setJobId(null);
          } else if (status.status === 'FAILED') {
            clearInterval(pollInterval);
            setError(`AI analysis failed: ${status.error || 'Unknown error'}`);
            setAnalyzing(false);
            setJobId(null);
          }
        } catch (pollError) {
          console.error('Failed to check analysis status:', pollError);
        }
      }, 5000);

      // Set timeout to stop polling after 10 minutes
      setTimeout(() => {
        clearInterval(pollInterval);
        if (analyzing) {
          setAnalyzing(false);
          setJobId(null);
          setError('AI analysis timed out. Please try again.');
        }
      }, 600000);

    } catch (err) {
      setError(`Failed to start AI analysis: ${err instanceof Error ? err.message : String(err)}`);
      setAnalyzing(false);
    }
  };

  const getCompatibilityColor = (level: string) => {
    switch (level.toLowerCase()) {
      case 'excellent': return 'green' as const;
      case 'good': return 'blue' as const;
      case 'fair': return 'grey' as const;
      case 'poor': return 'red' as const;
      default: return 'grey' as const;
    }
  };

  const getSeverityColor = (severity: string) => {
    switch (severity.toLowerCase()) {
      case 'high': return 'red' as const;
      case 'medium': return 'grey' as const;
      case 'low': return 'green' as const;
      default: return 'grey' as const;
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority.toLowerCase()) {
      case 'high': return 'red' as const;
      case 'medium': return 'blue' as const;
      case 'low': return 'green' as const;
      default: return 'grey' as const;
    }
  };

  return (
    <SpaceBetween direction="vertical" size="l">
      {error && (
        <Alert type="error" dismissible onDismiss={() => setError(null)}>
          {error}
        </Alert>
      )}

      {/* Analysis Input */}
      <Container header={<Header variant="h2">AI Assessment Configuration</Header>}>
        <SpaceBetween direction="vertical" size="m">
          <FormField
            label="Additional Context"
            description="Provide any specific requirements, concerns, or context that should be considered in the AI analysis."
          >
            <Textarea
              value={userContext}
              onChange={({ detail }) => setUserContext(detail.value)}
              placeholder="Enter any specific requirements, data quality concerns, business rules, or migration constraints that should be considered..."
              rows={4}
              disabled={analyzing}
            />
          </FormField>

          <Button
            variant="primary"
            onClick={handleStartAnalysis}
            loading={analyzing}
            disabled={analyzing}
          >
            {analyzing ? "Analyzing..." : "AI Assess"}
          </Button>

          {analyzing && (
            <Box>
              <SpaceBetween direction="vertical" size="s">
                <Spinner size="normal" />
                <Box variant="small">
                  AI is analyzing your source data compatibility with the target schema...
                </Box>
                {jobId && (
                  <Box variant="small" color="text-status-inactive">
                    Job ID: {jobId}
                  </Box>
                )}
              </SpaceBetween>
            </Box>
          )}
        </SpaceBetween>
      </Container>

      {/* Analysis Results */}
      {analysisResult && (
        <SpaceBetween direction="vertical" size="l">
          {/* Overall Assessment */}
          <Container header={<Header variant="h2">Overall Assessment</Header>}>
            <SpaceBetween direction="vertical" size="m">
              <ColumnLayout columns={3}>
                <Box>
                  <Box variant="awsui-key-label">Compatibility Score</Box>
                  <ProgressBar
                    value={analysisResult.overall_score}
                    additionalInfo={`${analysisResult.overall_score}%`}
                    description="Overall compatibility score"
                  />
                </Box>
                <Box>
                  <Box variant="awsui-key-label">Compatibility Level</Box>
                  <Badge color={getCompatibilityColor(analysisResult.compatibility_level)}>
                    {analysisResult.compatibility_level.toUpperCase()}
                  </Badge>
                </Box>
                <Box>
                  <Box variant="awsui-key-label">Transformation Complexity</Box>
                  <Badge color={getSeverityColor(analysisResult.transformation_complexity.estimated_effort)}>
                    {analysisResult.transformation_complexity.level.toUpperCase()}
                  </Badge>
                </Box>
              </ColumnLayout>

              <Box>
                <Box variant="awsui-key-label">Summary</Box>
                <Box>{analysisResult.summary}</Box>
              </Box>

              {analysisResult.created_at && (
                <Box variant="small" color="text-status-inactive">
                  Analysis completed: {new Date(analysisResult.created_at).toLocaleString()}
                </Box>
              )}
            </SpaceBetween>
          </Container>

          {/* Critical Issues */}
          {analysisResult.critical_issues.length > 0 && (
            <Container header={<Header variant="h2">Critical Issues</Header>}>
              <Table
                columnDefinitions={[
                  {
                    id: "issue",
                    header: "Issue",
                    cell: (item) => item.issue,
                  },
                  {
                    id: "impact",
                    header: "Impact",
                    cell: (item) => (
                      <Badge color={getSeverityColor(item.impact)}>
                        {item.impact.toUpperCase()}
                      </Badge>
                    ),
                  },
                  {
                    id: "affected_tables",
                    header: "Affected Tables",
                    cell: (item) => item.affected_tables.join(", ") || "N/A",
                  },
                  {
                    id: "recommendation",
                    header: "Recommendation",
                    cell: (item) => item.recommendation,
                  },
                ]}
                items={analysisResult.critical_issues}
                loadingText="Loading issues"
                empty={
                  <Box textAlign="center" color="inherit">
                    <b>No critical issues found</b>
                  </Box>
                }
              />
            </Container>
          )}

          {/* Data Quality Concerns */}
          {analysisResult.data_quality_concerns.length > 0 && (
            <Container header={<Header variant="h2">Data Quality Concerns</Header>}>
              <Table
                columnDefinitions={[
                  {
                    id: "concern",
                    header: "Concern",
                    cell: (item) => item.concern,
                  },
                  {
                    id: "severity",
                    header: "Severity",
                    cell: (item) => (
                      <Badge color={getSeverityColor(item.severity)}>
                        {item.severity.toUpperCase()}
                      </Badge>
                    ),
                  },
                  {
                    id: "affected_fields",
                    header: "Affected Fields",
                    cell: (item) => item.affected_fields.join(", ") || "N/A",
                  },
                  {
                    id: "suggestion",
                    header: "Suggestion",
                    cell: (item) => item.suggestion,
                  },
                ]}
                items={analysisResult.data_quality_concerns}
                loadingText="Loading concerns"
                empty={
                  <Box textAlign="center" color="inherit">
                    <b>No data quality concerns found</b>
                  </Box>
                }
              />
            </Container>
          )}

          {/* Missing Requirements */}
          {analysisResult.missing_requirements.length > 0 && (
            <Container header={<Header variant="h2">Missing Requirements</Header>}>
              <Table
                columnDefinitions={[
                  {
                    id: "requirement",
                    header: "Missing Requirement",
                    cell: (item) => item.requirement,
                  },
                  {
                    id: "target_field",
                    header: "Target Field",
                    cell: (item) => item.target_field,
                  },
                  {
                    id: "criticality",
                    header: "Criticality",
                    cell: (item) => (
                      <Badge color={item.criticality === 'required' ? 'red' : 'blue'}>
                        {item.criticality.toUpperCase()}
                      </Badge>
                    ),
                  },
                  {
                    id: "workaround",
                    header: "Workaround",
                    cell: (item) => item.workaround,
                  },
                ]}
                items={analysisResult.missing_requirements}
                loadingText="Loading requirements"
                empty={
                  <Box textAlign="center" color="inherit">
                    <b>No missing requirements found</b>
                  </Box>
                }
              />
            </Container>
          )}

          {/* Recommendations */}
          {analysisResult.recommendations.length > 0 && (
            <Container header={<Header variant="h2">Recommendations</Header>}>
              <Table
                columnDefinitions={[
                  {
                    id: "priority",
                    header: "Priority",
                    cell: (item) => (
                      <Badge color={getPriorityColor(item.priority)}>
                        {item.priority.toUpperCase()}
                      </Badge>
                    ),
                  },
                  {
                    id: "action",
                    header: "Recommended Action",
                    cell: (item) => item.action,
                  },
                  {
                    id: "rationale",
                    header: "Rationale",
                    cell: (item) => item.rationale,
                  },
                ]}
                items={analysisResult.recommendations}
                loadingText="Loading recommendations"
                empty={
                  <Box textAlign="center" color="inherit">
                    <b>No recommendations available</b>
                  </Box>
                }
              />
            </Container>
          )}

          {/* Transformation Complexity Details */}
          <Container header={<Header variant="h2">Transformation Complexity</Header>}>
            <SpaceBetween direction="vertical" size="m">
              <ColumnLayout columns={2}>
                <Box>
                  <Box variant="awsui-key-label">Complexity Level</Box>
                  <Badge color={getSeverityColor(analysisResult.transformation_complexity.estimated_effort)}>
                    {analysisResult.transformation_complexity.level.toUpperCase()}
                  </Badge>
                </Box>
                <Box>
                  <Box variant="awsui-key-label">Estimated Effort</Box>
                  <Badge color={getSeverityColor(analysisResult.transformation_complexity.estimated_effort)}>
                    {analysisResult.transformation_complexity.estimated_effort.toUpperCase()}
                  </Badge>
                </Box>
              </ColumnLayout>

              {analysisResult.transformation_complexity.main_challenges.length > 0 && (
                <Box>
                  <Box variant="awsui-key-label">Main Challenges</Box>
                  <ul>
                    {analysisResult.transformation_complexity.main_challenges.map((challenge, index) => (
                      <li key={index}>{challenge}</li>
                    ))}
                  </ul>
                </Box>
              )}
            </SpaceBetween>
          </Container>
        </SpaceBetween>
      )}

      {!analysisResult && !analyzing && (
        <Container>
          <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
            <SpaceBetween direction="vertical" size="m">
              <StatusIndicator type="pending">
                No AI assessment available
              </StatusIndicator>
              <Box variant="p">
                Click "AI Assess" to analyze your source data compatibility with the target schema.
              </Box>
            </SpaceBetween>
          </Box>
        </Container>
      )}
    </SpaceBetween>
  );
};

export default AIAssessment;