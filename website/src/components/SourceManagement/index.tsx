import {
  Alert,
  Box,
  Button,
  Container,
  SpaceBetween,
  Spinner,
  Tabs,
} from "@cloudscape-design/components";
import React, { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { sourceDataService } from "../../services/sourceDataService";
import AIAssessment from "./AIAssessment";
import AnalysisView from "./AnalysisView";
import { useAnalysis } from "./contexts/AnalysisContext";
import FileManager from "./FileManager";
import PreprocessingRules from "./PreprocessingRules";
import analysisService from "./services/analysisService";
import { exportYamlConfig } from "./utils/yamlExporter";

interface SourceAnalysisRefinementProps {
  onAnalysisSaved?: () => void;
}

const SourceAnalysisRefinement: React.FC<SourceAnalysisRefinementProps> = ({
  onAnalysisSaved,
}) => {
  const { state, dispatch } = useAnalysis();
  const { migrationId } = useParams<{ migrationId: string }>();
  const [activeTabId, setActiveTabId] = useState("analysis");
  const [loading, setLoading] = useState(false);
  const [componentLoading, setComponentLoading] = useState(true);
  const [filesLoaded, setFilesLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [iterationCount, setIterationCount] = useState(0);
  const [exportError, setExportError] = useState<string | null>(null);

  const currentFileId = state.currentFileId;
  const currentFile = currentFileId
    ? state.sourceFiles.find((f) => f.file_id === currentFileId)
    : null;
  const analysisResult = currentFileId
    ? state.analysisResults[currentFileId]
    : null;

  useEffect(() => {
    if (!migrationId) {
      setComponentLoading(false);
      setFilesLoaded(true);
      return;
    }

    // Fallback timeout to prevent infinite loading
    const fallbackTimer = setTimeout(() => {
      if (!filesLoaded) {
        setFilesLoaded(true);
        setComponentLoading(false);
      }
    }, 5000);

    return () => clearTimeout(fallbackTimer);
  }, [migrationId, filesLoaded]);

  // Handle files loaded state change
  const handleFilesLoaded = useCallback(() => {
    setFilesLoaded(true);
    setComponentLoading(false);
  }, []);

  useEffect(() => {
    if (filesLoaded) {
      setComponentLoading(false);
    }
  }, [filesLoaded]);

  const handleStartIteration = async () => {
    if (!currentFileId || !analysisResult) return;

    setLoading(true);
    setError(null);

    try {
      // Start a new iteration
      const iteration = await analysisService.startIteration(analysisResult);

      // Add the iteration to the state
      dispatch({
        type: "ADD_ITERATION",
        payload: {
          file_id: currentFileId,
          iteration,
        },
      });

      // Add suggested rules to the state
      dispatch({
        type: "SET_PREPROCESSING_RULES",
        payload: {
          file_id: currentFileId,
          rules: iteration.suggested_rules,
        },
      });

      setIterationCount((prev) => prev + 1);
      setActiveTabId("preprocessing");
    } catch (err) {
      setError(
        `Error starting iteration: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setLoading(false);
    }
  };

  const handleApplyRules = () => {
    // After rules are applied, increment the iteration count
    setIterationCount((prev) => prev + 1);

    // Update file status to indicate rules have been applied
    if (currentFileId) {
      dispatch({
        type: "UPDATE_FILE_STATUS",
        payload: { file_id: currentFileId, status: "processed" },
      });
    }

    // Stay on the preprocessing tab for further refinement
    setActiveTabId("preprocessing");
  };

  const handleFileSelect = async (fileId: string) => {
    // Reset iteration count when changing files
    setIterationCount(0);

    // Load preprocessing rules for the selected file if they exist
    try {
      const rules = await sourceDataService.getPreprocessingRules(fileId);
      if (rules && rules.rules && rules.rules.length > 0) {
        dispatch({
          type: "SET_PREPROCESSING_RULES",
          payload: {
            file_id: fileId,
            rules: rules.rules,
          },
        });
        // Reset modified flag for loaded rules
        dispatch({
          type: "SET_RULES_MODIFIED",
          payload: { file_id: fileId, modified: false },
        });
      }
    } catch (err) {
      console.error(`Error loading rules for file ${fileId}:`, err);
    }

    // Switch to appropriate tab based on file status
    const selectedFile = state.sourceFiles.find((f) => f.file_id === fileId);
    if (selectedFile) {
      if (
        selectedFile.status === "analyzed" ||
        selectedFile.status === "processed"
      ) {
        setActiveTabId("analysis");
      }
    }
  };

  const handleExportYaml = async () => {
    const migrationId = state.sourceFiles[0]?.file_path?.split("/")[0];
    if (!migrationId) return;

    try {
      setExportError(null);
      const result = await sourceDataService.generateSchema(migrationId);
      console.log("YAML schema generated:", result);
      onAnalysisSaved?.();
    } catch (error) {
      setExportError(
        `Error generating YAML schema: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
      console.error("Error generating YAML schema:", error);
    }
  };

  const handleExportYamlConfig = () => {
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

  const handleProcessFile = async (fileId: string) => {
    dispatch({
      type: "UPDATE_FILE_STATUS",
      payload: { file_id: fileId, status: "processing" },
    });

    try {
      const rules = state.preprocessingRules[fileId] || [];
      // Always save rules (including empty array) to ensure server state is updated
      await sourceDataService.savePreprocessingRules(fileId, { rules });

      const processResult = await sourceDataService.processFile(fileId);

      if (processResult.processed_sample) {
        const currentAnalysis = state.analysisResults[fileId];
        if (currentAnalysis) {
          dispatch({
            type: "SET_ANALYSIS_RESULTS",
            payload: {
              file_id: fileId,
              results: {
                ...currentAnalysis,
                analysis: {
                  ...currentAnalysis.analysis,
                  processed_sample: processResult.processed_sample,
                },
              },
            },
          });
        }
      }

      dispatch({
        type: "UPDATE_FILE_STATUS",
        payload: { file_id: fileId, status: "processed" },
      });

      dispatch({
        type: "SET_RULES_MODIFIED",
        payload: { file_id: fileId, modified: false },
      });

      // Reload file status from server to ensure consistency
      try {
        const updatedFiles = await sourceDataService.getMigrationFiles(
          migrationId!
        );
        const updatedFile = updatedFiles.find((f) => f.file_id === fileId);
        if (updatedFile) {
          dispatch({
            type: "UPDATE_FILE_STATUS",
            payload: { file_id: fileId, status: updatedFile.status as any },
          });
        }
      } catch (reloadErr) {
        console.error("Error reloading file status:", reloadErr);
      }
    } catch (err) {
      // If processing fails, revert to analyzed status instead of error
      // since the file analysis is still valid
      dispatch({
        type: "UPDATE_FILE_STATUS",
        payload: { file_id: fileId, status: "analyzed" },
      });
      console.error("Error processing file:", err);
      // Show error to user but don't mark file as error since analysis is still valid
      setExportError(
        `Error processing file: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  const renderContent = () => {
    if (!currentFileId || !currentFile) {
      return (
        <Container>
          <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
            <Box variant="h3">No file selected</Box>
            <Box variant="p">
              Please upload and select a file to begin analysis.
            </Box>
          </Box>
        </Container>
      );
    }

    if (loading) {
      return (
        <Container>
          <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
            <SpaceBetween direction="vertical" size="s">
              <Spinner size="large" />
              <Box variant="h3">Processing...</Box>
            </SpaceBetween>
          </Box>
        </Container>
      );
    }

    if (error) {
      return <Alert type="error">{error}</Alert>;
    }

    if (currentFile.status === "uploaded" || currentFile.status === "error") {
      return (
        <Container>
          <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
            <Box variant="h3">File needs analysis</Box>
            <Box variant="p">Please analyze the file before proceeding.</Box>
          </Box>
        </Container>
      );
    }

    if (currentFile.status === "analyzing") {
      return (
        <Container>
          <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
            <SpaceBetween direction="vertical" size="s">
              <Spinner size="large" />
              <Box variant="h3">Analyzing file...</Box>
            </SpaceBetween>
          </Box>
        </Container>
      );
    }

    return (
      <Tabs
        activeTabId={activeTabId}
        onChange={({ detail }) => setActiveTabId(detail.activeTabId)}
        tabs={[
          {
            id: "analysis",
            label: "Analysis",
            content: analysisResult ? (
              <AnalysisView analysis={analysisResult} />
            ) : (
              <Container>
                <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                  <Box variant="h3">No analysis results available</Box>
                  <Box variant="p">
                    Upload and analyze a file to see the results here.
                  </Box>
                </Box>
              </Container>
            ),
          },
          {
            id: "preprocessing",
            label: "Preprocessing Rules",
            content: currentFileId ? (
              <PreprocessingRules
                fileId={currentFileId}
                onApplyRules={handleApplyRules}
                iterationCount={iterationCount}
                onProcessFile={handleProcessFile}
              />
            ) : (
              <Container>
                <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                  <Box variant="h3">No file selected</Box>
                  <Box variant="p">
                    Select a file to manage preprocessing rules.
                  </Box>
                </Box>
              </Container>
            ),
            disabled:
              !currentFileId ||
              !analysisResult ||
              (currentFile.status !== "analyzed" &&
                currentFile.status !== "processed"),
          },
          {
            id: "ai-assessment",
            label: "AI Assessment",
            content: migrationId ? (
              <AIAssessment migrationId={migrationId} />
            ) : (
              <Container>
                <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                  <Box variant="h3">No migration selected</Box>
                  <Box variant="p">
                    Migration ID is required for AI assessment.
                  </Box>
                </Box>
              </Container>
            ),
            disabled: !migrationId,
          },
        ]}
      />
    );
  };

  if (componentLoading) {
    return (
      <Box textAlign="center" padding={{ top: "xl", bottom: "xl" }}>
        <SpaceBetween direction="vertical" size="m">
          <Spinner size="large" />
          <Box variant="h3">Loading Source Analysis...</Box>
          <Box variant="p">
            Please wait while we load your migration data and source files.
          </Box>
        </SpaceBetween>
      </Box>
    );
  }

  return (
    <SpaceBetween size="l">
      {exportError && (
        <Alert type="error" dismissible onDismiss={() => setExportError(null)}>
          {exportError}
        </Alert>
      )}

      {/* File Manager */}
      <FileManager
        onFileSelect={handleFileSelect}
        onFilesLoaded={handleFilesLoaded}
        onExportYaml={handleExportYaml}
        onExportYamlConfig={handleExportYamlConfig}
        onProcessFile={handleProcessFile}
      />

      {/* Main Content Area */}
      {renderContent()}
    </SpaceBetween>
  );
};

export default SourceAnalysisRefinement;
