import {
  Alert,
  Badge,
  Box,
  Button,
  Container,
  Header,
  ProgressBar,
  SpaceBetween,
  Spinner,
  StatusIndicator,
  Table,
  Tabs,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { sourceDataService } from "../../services/sourceDataService";
import { PreprocessingRule } from "../../types/source";
import { useAnalysis } from "./contexts/AnalysisContext";
import DataPreview from "./DataPreview";
import RuleEditor from "./RuleEditor";
import { exportYamlConfig } from "./utils/yamlExporter";

interface PreprocessingRulesProps {
  fileId: string;
  onApplyRules: () => void;
  iterationCount: number;
  onProcessFile?: (fileId: string) => void;
}

const PreprocessingRules: React.FC<PreprocessingRulesProps> = ({
  fileId,
  onApplyRules,
  iterationCount,
  onProcessFile,
}) => {
  const { state, dispatch } = useAnalysis();
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingRule, setEditingRule] = useState<PreprocessingRule | undefined>(
    undefined
  );
  const [activeTabId, setActiveTabId] = useState("rules");
  const [exportError, setExportError] = useState<string | null>(null);
  const [dataQuality, setDataQuality] = useState<number | null>(null);
  const [qualityImprovement, setQualityImprovement] = useState<number | null>(
    null
  );
  const [processedData, setProcessedData] = useState<any>(null);
  const [loadingProcessedData, setLoadingProcessedData] = useState(false);

  const rules = state.preprocessingRules[fileId] || [];
  const analysisResult = state.analysisResults[fileId];
  const currentFile = state.sourceFiles.find((f) => f.file_id === fileId);
  const rulesModified = state.rulesModified[fileId] || false;
  const canProcess =
    currentFile?.status === "analyzed" ||
    currentFile?.status === "error" ||
    (currentFile?.status === "processed" && rulesModified);

  useEffect(() => {
    // Calculate estimated data quality after applying rules
    if (analysisResult) {
      const baseQuality = analysisResult.analysis.data_quality.overall_score;

      // Simple estimation: each rule improves quality by a small percentage
      // In a real app, this would be a more sophisticated calculation
      const enabledRules = rules.filter((r) => r.enabled).length;
      const estimatedImprovement = Math.min(enabledRules * 2, 15); // Cap at 15% improvement

      const estimatedQuality = Math.min(
        baseQuality + estimatedImprovement,
        100
      );

      setDataQuality(estimatedQuality);
      setQualityImprovement(estimatedImprovement);
    }
  }, [analysisResult, rules]);

  const loadProcessedData = async () => {
    if (currentFile?.status !== "processed" || loadingProcessedData) return;

    setLoadingProcessedData(true);
    try {
      const data = await sourceDataService.getProcessedData(fileId);
      setProcessedData(data);
    } catch (error) {
      console.error("Failed to load processed data:", error);
      setProcessedData(null);
    } finally {
      setLoadingProcessedData(false);
    }
  };

  useEffect(() => {
    if (
      activeTabId === "processed" &&
      currentFile?.status === "processed" &&
      !processedData
    ) {
      loadProcessedData();
    }
  }, [activeTabId, currentFile?.status, fileId]);

  // Clear processed data when file changes or iteration changes (re-processing)
  useEffect(() => {
    setProcessedData(null);
  }, [fileId, iterationCount]);

  const handleExportYaml = () => {
    try {
      setExportError(null);
      exportYamlConfig(
        state.sourceFiles,
        state.analysisResults,
        state.preprocessingRules
      );
    } catch (error) {
      setExportError(
        `Error exporting YAML: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      console.error("Error exporting YAML:", error);
    }
  };

  const handleAddRule = () => {
    setEditingRule(undefined);
    setShowRuleModal(true);
  };

  const handleEditRule = (rule: PreprocessingRule) => {
    setEditingRule(rule);
    setShowRuleModal(true);
  };

  const handleSaveRule = (rule: PreprocessingRule) => {
    if (editingRule) {
      // Update existing rule
      dispatch({
        type: "UPDATE_PREPROCESSING_RULE",
        payload: {
          file_id: fileId,
          rule_id: editingRule.rule_id,
          updates: rule,
        },
      });
    } else {
      // Add new rule
      dispatch({
        type: "ADD_PREPROCESSING_RULE",
        payload: {
          file_id: fileId,
          rule: rule,
        },
      });
    }
    setShowRuleModal(false);
  };

  const handleRemoveRule = (ruleId: string) => {
    dispatch({
      type: "REMOVE_PREPROCESSING_RULE",
      payload: {
        file_id: fileId,
        rule_id: ruleId,
      },
    });
  };

  const handleClearAllRules = () => {
    // Remove all rules for this file
    rules.forEach((rule) => {
      dispatch({
        type: "REMOVE_PREPROCESSING_RULE",
        payload: {
          file_id: fileId,
          rule_id: rule.rule_id,
        },
      });
    });
  };

  const handleToggleRule = (rule: PreprocessingRule) => {
    dispatch({
      type: "UPDATE_PREPROCESSING_RULE",
      payload: {
        file_id: fileId,
        rule_id: rule.rule_id,
        updates: { enabled: !rule.enabled },
      },
    });
  };

  const getRuleTypeColor = (
    ruleType: string
  ): "blue" | "green" | "red" | "grey" => {
    switch (ruleType) {
      case "null_replacement":
        return "blue";
      case "data_conversion":
        return "green";
      case "text_cleaning":
        return "grey";
      case "function_based":
        return "red";
      default:
        return "grey";
    }
  };

  const getQualityScoreColor = (score: number) => {
    if (score >= 90) return "success" as const;
    if (score >= 70) return "info" as const;
    return "error" as const;
  };

  return (
    <Tabs
      activeTabId={activeTabId}
      onChange={({ detail }) => setActiveTabId(detail.activeTabId)}
      tabs={[
        {
          id: "rules",
          label: "Preprocessing Rules",
          content: (
            <Container
              header={
                <Header
                  variant="h2"
                  description={`Define rules to clean and transform your data`}
                  actions={
                    <SpaceBetween direction="horizontal" size="xs">
                      {rules.length > 0 && (
                        <Button onClick={handleClearAllRules}>
                          Clear All Rules
                        </Button>
                      )}
                      <Button onClick={handleAddRule}>Add Rule</Button>
                      {canProcess && onProcessFile && (
                        <Button
                          variant="primary"
                          onClick={() => onProcessFile(fileId)}
                          iconName={
                            currentFile?.status === "processed" && rulesModified
                              ? "refresh"
                              : undefined
                          }
                        >
                          {currentFile?.status === "processed" && rulesModified
                            ? "Re-Process"
                            : "Process"}
                        </Button>
                      )}
                    </SpaceBetween>
                  }
                >
                  Preprocessing Rules
                </Header>
              }
            >
              <SpaceBetween size="l">
                {exportError && (
                  <Alert
                    type="error"
                    dismissible
                    onDismiss={() => setExportError(null)}
                  >
                    {exportError}
                  </Alert>
                )}

                {/* Data Quality Estimation */}
                {dataQuality !== null && analysisResult && (
                  <Container
                    header={
                      <Header variant="h3">Estimated Data Quality</Header>
                    }
                  >
                    <SpaceBetween size="m">
                      <Box>
                        <SpaceBetween direction="vertical" size="xs">
                          <Box variant="awsui-key-label">
                            Original Quality Score
                          </Box>
                          <ProgressBar
                            value={
                              analysisResult.analysis.data_quality.overall_score
                            }
                            label={`${analysisResult.analysis.data_quality.overall_score.toFixed(
                              1
                            )}%`}
                          />
                        </SpaceBetween>
                      </Box>
                      <Box>
                        <SpaceBetween direction="vertical" size="xs">
                          <Box variant="awsui-key-label">
                            Estimated Quality After Preprocessing
                          </Box>
                          <ProgressBar
                            value={dataQuality}
                            label={`${dataQuality.toFixed(1)}%`}
                          />
                        </SpaceBetween>
                      </Box>
                      {qualityImprovement && qualityImprovement > 0 && (
                        <Alert type="success">
                          Estimated quality improvement: +
                          {qualityImprovement.toFixed(1)}%
                        </Alert>
                      )}
                      <Alert type="info">
                        This is an estimation based on the rules you've defined.
                        Actual quality may vary.
                      </Alert>
                    </SpaceBetween>
                  </Container>
                )}

                {rules.length === 0 && currentFile?.status === "processed" ? (
                  <Alert type="success">
                    Preprocessing has been skipped because the data already
                    meets quality standards.
                  </Alert>
                ) : rules.length === 0 ? (
                  <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                    <Box variant="h4">No rules defined</Box>
                    <Box variant="p">
                      If your data already meets quality standards, processing
                      will proceed without rules. Otherwise, add preprocessing
                      rules to clean and transform your data.
                    </Box>
                  </Box>
                ) : (
                  <Table
                    columnDefinitions={[
                      {
                        id: "rule_type",
                        header: "Rule Type",
                        cell: (item) => (
                          <Badge color={getRuleTypeColor(item.rule_type)}>
                            {item.rule_type.replace("_", " ")}
                          </Badge>
                        ),
                      },
                      {
                        id: "rule_description",
                        header: "Description",
                        cell: (item) => item.rule_description,
                      },
                      {
                        id: "parameters",
                        header: "Parameters",
                        cell: (item: any) => {
                          const params = item.parameters || ({} as any);
                          if (item.rule_type === "text_cleaning") {
                            return `Operation: ${
                              (params as any).operation || "N/A"
                            }`;
                          } else if (item.rule_type === "null_replacement") {
                            return `Replace with: "${
                              (params as any).new_value || ""
                            }"`;
                          } else if (item.rule_type === "data_conversion") {
                            return `Convert to: ${
                              (params as any).data_type || "N/A"
                            }`;
                          } else if (item.rule_type === "function_based") {
                            return `Function: ${
                              (params as any).function_name || "N/A"
                            }`;
                          } else if (item.rule_type === "pandas_apply") {
                            return `Code: ${
                              (params as any).code ? "Defined" : "N/A"
                            }`;
                          }
                          return "N/A";
                        },
                      },
                      {
                        id: "column_target",
                        header: "Target Column",
                        cell: (item) => item.column_target || "All columns",
                      },
                      {
                        id: "status",
                        header: "Status",
                        cell: (item) => (
                          <StatusIndicator
                            type={item.enabled ? "success" : "stopped"}
                          >
                            {item.enabled ? "Enabled" : "Disabled"}
                          </StatusIndicator>
                        ),
                      },
                      {
                        id: "actions",
                        header: "Actions",
                        cell: (item) => (
                          <SpaceBetween direction="horizontal" size="xs">
                            <Button onClick={() => handleToggleRule(item)}>
                              {item.enabled ? "Disable" : "Enable"}
                            </Button>
                            <Button onClick={() => handleEditRule(item)}>
                              Edit
                            </Button>
                            <Button
                              onClick={() => handleRemoveRule(item.rule_id)}
                            >
                              Remove
                            </Button>
                          </SpaceBetween>
                        ),
                      },
                    ]}
                    items={rules}
                    empty={
                      <Box textAlign="center" color="inherit">
                        <b>No rules</b>
                        <Box
                          padding={{ bottom: "s" }}
                          variant="p"
                          color="inherit"
                        >
                          No preprocessing rules have been defined.
                        </Box>
                      </Box>
                    }
                  />
                )}

                {rules.length > 0 && (
                  <Alert type="info">
                    Use the "Process Data" button in the Available Files table
                    to process your data using these rules.
                  </Alert>
                )}
              </SpaceBetween>

              {showRuleModal && analysisResult && (
                <RuleEditor
                  visible={showRuleModal}
                  onDismiss={() => setShowRuleModal(false)}
                  onSubmit={handleSaveRule}
                  initialRule={editingRule}
                  columns={analysisResult.analysis.columns}
                />
              )}
            </Container>
          ),
        },
        {
          id: "preview",
          label: "Data Preview",
          content: currentFile ? (
            <DataPreview fileUrl={fileId} fileName={currentFile.file_name} />
          ) : (
            <Container>
              <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                <Box variant="h4">No file selected</Box>
                <Box variant="p">Select a file to view data preview.</Box>
              </Box>
            </Container>
          ),
        },
        {
          id: "processed",
          label: "Processed Data",
          content: loadingProcessedData ? (
            <Container>
              <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                <SpaceBetween direction="vertical" size="s">
                  <Spinner size="large" />
                  <Box variant="h4">Loading processed data...</Box>
                </SpaceBetween>
              </Box>
            </Container>
          ) : processedData?.processed_sample ? (
            <Container
              header={
                <Header
                  variant="h2"
                  description={`Sample of processed data (first 10 of ${processedData.total_rows} rows)`}
                >
                  Processed Data Preview
                </Header>
              }
            >
              <Table
                columnDefinitions={Object.keys(
                  processedData.processed_sample[0]
                ).map((key) => ({
                  id: key,
                  header: key,
                  cell: (item: any) => item[key] || "",
                }))}
                items={processedData.processed_sample}
                variant="embedded"
              />
            </Container>
          ) : (
            <Container>
              <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                <Box variant="h4">No processed data available</Box>
                <Box variant="p">
                  Process the file to see the processed data preview.
                </Box>
              </Box>
            </Container>
          ),
          disabled: currentFile?.status !== "processed",
        },
      ]}
    />
  );
};

export default PreprocessingRules;
