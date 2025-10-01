import {
  Alert,
  Box,
  Button,
  Container,
  Header,
  ProgressBar,
  SpaceBetween,
  StatusIndicator,
  Table,
} from "@cloudscape-design/components";
import React, { useState } from "react";
import { mappingsService } from "../../services/mappingsService";
import { useParams } from "react-router-dom";

interface ValidationResult {
  sample_id: string;
  created_at: string;
  sample_size: number;
  success_rate: number;
  overall_quality_score: number;
  failures: {
    target_column_id: string;
    failure_count: number;
    failure_rate: number;
    sample_failures: any[];
  }[];
}

interface ValidationResultsProps {
  mappingConfig?: any;
}

const ValidationResults: React.FC<ValidationResultsProps> = ({
  mappingConfig,
}) => {
  const { migrationId } = useParams<{ migrationId: string }>();
  const [validationResults, setValidationResults] = useState<
    ValidationResult[]
  >([]);
  const [loading, setLoading] = useState(false);
  const [validationScore, setValidationScore] = useState<number>(0);
  const [totalValid, setTotalValid] = useState<number>(0);
  const [totalMappings, setTotalMappings] = useState<number>(0);

  const handleValidateMappings = async () => {
    if (!migrationId || !mappingConfig) return;

    setLoading(true);
    try {
      const result = await mappingsService.validateMappings(
        migrationId,
        mappingConfig
      );
      setValidationScore(result.validation_score);
      setTotalValid(result.total_valid);
      setTotalMappings(result.total_mappings);

      // Convert results to expected format
      const formattedResults = Object.entries(result.results).map(
        ([tableName, tableResults]: [string, any]) => ({
          sample_id: tableName,
          created_at: new Date().toISOString(),
          sample_size: tableResults.length,
          success_rate:
            (tableResults.filter((r: any) => r.is_valid).length /
              tableResults.length) *
            100,
          overall_quality_score: result.validation_score / 100,
          failures: tableResults
            .filter((r: any) => !r.is_valid)
            .map((r: any) => ({
              target_column_id: r.target_field,
              failure_count: r.issues.length,
              failure_rate: 100,
              sample_failures: r.issues,
            })),
        })
      );

      setValidationResults(formattedResults);
    } catch (error) {
      console.error("Validation failed:", error);
    } finally {
      setLoading(false);
    }
  };

  const getQualityIndicator = (score: number) => {
    if (score >= 0.9)
      return <StatusIndicator type="success">Excellent</StatusIndicator>;
    if (score >= 0.7)
      return <StatusIndicator type="warning">Good</StatusIndicator>;
    if (score >= 0.5)
      return <StatusIndicator type="error">Poor</StatusIndicator>;
    return <StatusIndicator type="error">Failed</StatusIndicator>;
  };

  return (
    <SpaceBetween size="l">
      <Container
        header={
          <Header
            variant="h3"
            description="Validate mapping accuracy with sample data"
            actions={
              <Button
                variant="primary"
                onClick={handleValidateMappings}
                loading={loading}
                disabled={!mappingConfig}
              >
                Run Validation
              </Button>
            }
          >
            Mapping Validation Results
          </Header>
        }
      >
        {validationResults.length === 0 ? (
          <Box textAlign="center" color="inherit">
            <b>No validation results available</b>
            <Box padding={{ bottom: "s" }} variant="p" color="inherit">
              {!mappingConfig
                ? "Load mappings first, then run validation."
                : "Run validation to check your mapping configuration."}
            </Box>
          </Box>
        ) : (
          <SpaceBetween size="m">
            <Box>
              <b>Validation Score: {validationScore.toFixed(1)}%</b> (
              {totalValid}/{totalMappings} mappings valid)
            </Box>
            <Table
              columnDefinitions={[
                {
                  id: "sample_id",
                  header: "Sample ID",
                  cell: (item) => item.sample_id,
                },
                {
                  id: "sample_size",
                  header: "Sample Size",
                  cell: (item) => item.sample_size.toLocaleString(),
                },
                {
                  id: "success_rate",
                  header: "Success Rate",
                  cell: (item) => (
                    <ProgressBar
                      value={item.success_rate}
                      additionalInfo={`${Math.round(item.success_rate)}%`}
                    />
                  ),
                },
                {
                  id: "quality_score",
                  header: "Quality Score",
                  cell: (item) =>
                    getQualityIndicator(item.overall_quality_score),
                },
                {
                  id: "created_at",
                  header: "Validated At",
                  cell: (item) => new Date(item.created_at).toLocaleString(),
                },
              ]}
              items={validationResults}
            />
          </SpaceBetween>
        )}
      </Container>

      {/* Sample Failures Section */}
      <Container header={<Header variant="h3">Mapping Failures</Header>}>
        <Alert type="info">
          Detailed failure analysis will be shown here after validation runs.
        </Alert>
      </Container>
    </SpaceBetween>
  );
};

export default ValidationResults;
