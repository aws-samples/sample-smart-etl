import React, { useState, useEffect } from "react";
import {
  Container,
  Header,
  SpaceBetween,
  Button,
  FileUpload as CloudscapeFileUpload,
  Alert,
  Table,
  Box,
  StatusIndicator,
  Tabs,
  ColumnLayout,
} from "@cloudscape-design/components";
import { useParams } from "react-router-dom";
import { useAnalysis } from "./contexts/AnalysisContext";
import analysisService from "./services/analysisService";
import fileStorageService from "./services/fileStorageService";
import { sourceDataService } from "../../services/sourceDataService";

interface FileManagerProps {
  onFileSelect: (fileId: string) => void;
  onFilesLoaded?: () => void;
  onExportYaml?: () => void;
  onExportYamlConfig?: () => void;
  onProcessFile?: (fileId: string) => void;
}

const FileManager: React.FC<FileManagerProps> = ({
  onFileSelect,
  onFilesLoaded,
  onExportYaml,
  onExportYamlConfig,
  onProcessFile,
}) => {
  const { migrationId } = useParams<{ migrationId: string }>();
  const { state, dispatch } = useAnalysis();
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTabId, setActiveTabId] = useState("manage");
  const [autoSaving, setAutoSaving] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);

  // Load existing files for this migration on component mount
  useEffect(() => {
    const loadExistingFiles = async () => {
      if (!migrationId) return;

      try {
        const existingFiles = await sourceDataService.getMigrationFiles(
          migrationId
        );
        // Clear existing files first to avoid duplicates
        dispatch({ type: "CLEAR_SOURCE_FILES" });

        for (const file of existingFiles) {
          dispatch({
            type: "ADD_SOURCE_FILE",
            payload: {
              file_id: file.file_id,
              file_name: file.file_name,
              file_path: file.file_path,
              file_size: file.file_size,
              status: file.status as
                | "uploaded"
                | "analyzing"
                | "analyzed"
                | "processing"
                | "processed"
                | "reprocessing"
                | "error",
            },
          });

          // Load analysis results for analyzed/processed files
          if (
            file.status === "analyzed" ||
            file.status === "processed" ||
            file.status === "reprocessing"
          ) {
            try {
              const analysis = await sourceDataService.getFileAnalysis(
                file.file_id
              );

              dispatch({
                type: "SET_ANALYSIS_RESULTS",
                payload: { file_id: file.file_id, results: analysis },
              });
            } catch (err) {
              console.error(
                `Error loading analysis for file ${file.file_id}:`,
                err
              );
            }

            // Load preprocessing rules if they exist
            try {
              const rules = await sourceDataService.getPreprocessingRules(
                file.file_id
              );
              if (rules && rules.rules && rules.rules.length > 0) {
                dispatch({
                  type: "SET_PREPROCESSING_RULES",
                  payload: {
                    file_id: file.file_id,
                    rules: rules.rules,
                  },
                });
                // Reset modified flag for loaded rules
                dispatch({
                  type: "SET_RULES_MODIFIED",
                  payload: { file_id: file.file_id, modified: false },
                });
              }
            } catch (err) {
              console.error(
                `Error loading rules for file ${file.file_id}:`,
                err
              );
            }
          }
        }
      } catch (err) {
        console.error("Error loading existing files:", err);
      } finally {
        // Notify parent that files have been loaded (or attempted to load)
        onFilesLoaded?.();
      }
    };

    loadExistingFiles();
  }, [migrationId, dispatch, onFilesLoaded]);

  // Auto-save when all files are processed
  useEffect(() => {
    const allProcessed =
      state.sourceFiles.length > 0 &&
      state.sourceFiles.every((file) => file.status === "processed");

    if (allProcessed && !autoSaving && !hasSaved) {
      const autoSave = async () => {
        setAutoSaving(true);
        try {
          await onExportYaml?.();
          setHasSaved(true);
        } catch (err) {
          console.error("Auto-save failed:", err);
        } finally {
          setAutoSaving(false);
        }
      };
      autoSave();
    }
  }, [state.sourceFiles.map((f) => f.status).join(","), autoSaving, hasSaved]);

  // Reset saved state when files change or any file is re-processed
  useEffect(() => {
    setHasSaved(false);
  }, [
    state.sourceFiles.length,
    state.sourceFiles.map((f) => `${f.file_id}-${f.status}`).join(","),
  ]);

  const handleFileChange = (files: File[]) => {
    setFiles(files);
    setError(null);
  };

  const handleUpload = async () => {
    if (files.length === 0) {
      setError("Please select at least one file to upload.");
      return;
    }

    if (!migrationId) {
      setError(
        "Migration ID not found. Please navigate from a valid migration."
      );
      return;
    }

    setUploading(true);
    setError(null);

    try {
      for (const file of files) {
        // Upload the file using the real API
        const sourceFile = await analysisService.uploadFile(file, migrationId);

        // Store the file in the global storage service
        fileStorageService.storeFile(sourceFile.file_id, file);

        // Add the file to the state
        dispatch({
          type: "ADD_SOURCE_FILE",
          payload: sourceFile,
        });
      }

      // Clear the file input
      setFiles([]);

      // Switch to the manage tab after upload
      setActiveTabId("manage");
    } catch (err) {
      setError(
        `Error uploading files: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setUploading(false);
    }
  };

  const handleAnalyzeAll = async () => {
    const unanalyzedFiles = state.sourceFiles.filter(
      (file) => file.status === "uploaded"
    );

    if (unanalyzedFiles.length === 0) return;

    setAnalyzing(true);
    setError(null);

    try {
      for (const file of unanalyzedFiles) {
        // Update file status to analyzing
        dispatch({
          type: "UPDATE_FILE_STATUS",
          payload: { file_id: file.file_id, status: "analyzing" },
        });

        try {
          // Call the API to analyze the file
          const result = await sourceDataService.analyzeFile(file.file_id);

          // Store the analysis results
          dispatch({
            type: "SET_ANALYSIS_RESULTS",
            payload: { file_id: file.file_id, results: result.analysis },
          });

          // Update file status to analyzed
          dispatch({
            type: "UPDATE_FILE_STATUS",
            payload: { file_id: file.file_id, status: "analyzed" },
          });
        } catch (err) {
          dispatch({
            type: "UPDATE_FILE_STATUS",
            payload: { file_id: file.file_id, status: "error" },
          });
          console.error(`Error analyzing file ${file.file_id}:`, err);
        }
      }

      // Set the first analyzed file as current
      const firstAnalyzed = state.sourceFiles.find(
        (f) => f.status === "analyzed"
      );
      if (firstAnalyzed) {
        dispatch({
          type: "SET_CURRENT_FILE",
          payload: firstAnalyzed.file_id,
        });
        onFileSelect(firstAnalyzed.file_id);
      }
    } catch (err) {
      setError(
        `Error during bulk analysis: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSelectFile = async (fileId: string) => {
    const file = state.sourceFiles.find((f) => f.file_id === fileId);

    // If file is analyzed/processed but we don't have analysis results, load them
    if (
      (file?.status === "analyzed" ||
        file?.status === "processed" ||
        file?.status === "reprocessing") &&
      !state.analysisResults[fileId]
    ) {
      try {
        const analysis = await sourceDataService.getFileAnalysis(fileId);

        dispatch({
          type: "SET_ANALYSIS_RESULTS",
          payload: { file_id: fileId, results: analysis },
        });
      } catch (err) {
        console.error("Error loading analysis:", err);
      }
    }

    dispatch({
      type: "SET_CURRENT_FILE",
      payload: fileId,
    });

    onFileSelect(fileId);
  };

  const getStatusIndicator = (status: string, fileId: string) => {
    const rulesModified = state.rulesModified[fileId] || false;

    switch (status) {
      case "uploaded":
        return <StatusIndicator type="pending">Uploaded</StatusIndicator>;
      case "analyzing":
        return <StatusIndicator type="in-progress">Analyzing</StatusIndicator>;
      case "analyzed":
        return <StatusIndicator type="success">Analyzed</StatusIndicator>;
      case "processing":
        return <StatusIndicator type="in-progress">Processing</StatusIndicator>;
      case "processed":
        return rulesModified ? (
          <StatusIndicator type="warning">Needs Re-Processing</StatusIndicator>
        ) : (
          <StatusIndicator type="success">Processed</StatusIndicator>
        );
      case "reprocessing":
        return (
          <StatusIndicator type="pending">Needs Reprocessing</StatusIndicator>
        );
      case "error":
        return <StatusIndicator type="error">Error</StatusIndicator>;
      default:
        return <StatusIndicator type="pending">Pending</StatusIndicator>;
    }
  };

  return (
    <Container
      header={
        <Header
          variant="h2"
          description="Upload and manage source data files for analysis and preprocessing"
        >
          Source Data Management
        </Header>
      }
    >
      <SpaceBetween size="l">
        {error && <Alert type="error">{error}</Alert>}

        {/* Action Buttons */}
        {(() => {
          const unanalyzedFiles = state.sourceFiles.filter(
            (file) => file.status === "uploaded"
          );
          const allProcessed =
            state.sourceFiles.length > 0 &&
            state.sourceFiles.every((file) => file.status === "processed");

          return (
            <Container>
              <SpaceBetween direction="horizontal" size="xs">
                {unanalyzedFiles.length > 0 && (
                  <Button
                    variant="primary"
                    onClick={handleAnalyzeAll}
                    loading={analyzing}
                    disabled={analyzing}
                  >
                    {analyzing
                      ? "Analyzing Files..."
                      : `Analyze All Files (${unanalyzedFiles.length})`}
                  </Button>
                )}
                {autoSaving ? (
                  <Button loading={true}>Auto-Saving...</Button>
                ) : allProcessed && hasSaved ? (
                  <Button onClick={onExportYaml} iconName="status-positive">
                    Saved
                  </Button>
                ) : (
                  <Button onClick={onExportYaml} disabled={!allProcessed}>
                    Save
                  </Button>
                )}
                <Button
                  iconName="download"
                  onClick={onExportYamlConfig}
                  disabled={!allProcessed}
                >
                  YAML Config
                </Button>
              </SpaceBetween>
            </Container>
          );
        })()}

        <Tabs
          activeTabId={activeTabId}
          onChange={({ detail }) => setActiveTabId(detail.activeTabId)}
          tabs={[
            {
              id: "manage",
              label: "Manage Files",
              content: (
                <Table
                  header={<Header variant="h3">Available Files</Header>}
                  columnDefinitions={[
                    {
                      id: "file_name",
                      header: "File Name",
                      cell: (item) => item.file_name,
                    },
                    {
                      id: "file_size",
                      header: "Size",
                      cell: (item) => {
                        if (item.file_size < 1024) {
                          return `${item.file_size} B`;
                        } else if (item.file_size < 1024 * 1024) {
                          return `${Math.round(item.file_size / 1024)} KB`;
                        } else {
                          return `${Math.round(
                            item.file_size / (1024 * 1024)
                          )} MB`;
                        }
                      },
                    },
                    {
                      id: "status",
                      header: "Status",
                      cell: (item) =>
                        getStatusIndicator(item.status, item.file_id),
                    },
                    {
                      id: "actions",
                      header: "Actions",
                      cell: (item) => (
                        <SpaceBetween direction="horizontal" size="xs">
                          {item.status === "analyzed" ||
                          item.status === "error" ||
                          (item.status === "processed" &&
                            state.rulesModified[item.file_id]) ? (
                            <Button
                              onClick={() => onProcessFile?.(item.file_id)}
                              disabled={item.status === "processing"}
                              variant={
                                item.status === "processed" &&
                                state.rulesModified[item.file_id]
                                  ? "normal"
                                  : "normal"
                              }
                              iconName={
                                item.status === "processed" &&
                                state.rulesModified[item.file_id]
                                  ? "refresh"
                                  : undefined
                              }
                            >
                              {item.status === "processing"
                                ? "Processing..."
                                : item.status === "processed" &&
                                  state.rulesModified[item.file_id]
                                ? "Re-Process"
                                : "Process Data"}
                            </Button>
                          ) : (
                            <Button
                              variant={
                                item.file_id === state.currentFileId
                                  ? "primary"
                                  : "normal"
                              }
                              onClick={() => handleSelectFile(item.file_id)}
                              disabled={
                                item.status === "analyzing" ||
                                item.status === "processing" ||
                                item.status === "uploaded"
                              }
                            >
                              {item.file_id === state.currentFileId
                                ? "Selected"
                                : "Select"}
                            </Button>
                          )}
                        </SpaceBetween>
                      ),
                    },
                  ]}
                  items={state.sourceFiles}
                  selectedItems={
                    state.currentFileId
                      ? ([
                          state.sourceFiles.find(
                            (f) => f.file_id === state.currentFileId
                          ),
                        ].filter(Boolean) as any[])
                      : []
                  }
                  selectionType="single"
                  onSelectionChange={({ detail }) => {
                    if (detail.selectedItems.length > 0) {
                      const selectedFile = detail.selectedItems[0];
                      if (selectedFile.status !== "analyzing") {
                        handleSelectFile(selectedFile.file_id);
                      }
                    }
                  }}
                  empty={
                    <Box textAlign="center" color="inherit">
                      <b>No files</b>
                      <Box
                        padding={{ bottom: "s" }}
                        variant="p"
                        color="inherit"
                      >
                        No files have been uploaded.
                      </Box>
                    </Box>
                  }
                />
              ),
              disabled: state.sourceFiles.length === 0,
            },
            {
              id: "upload",
              label: "Upload Files",
              content: (
                <SpaceBetween size="l">
                  <CloudscapeFileUpload
                    onChange={({ detail }) => handleFileChange(detail.value)}
                    value={files}
                    multiple
                    accept=".csv"
                    i18nStrings={{
                      uploadButtonText: (e) =>
                        e ? "Choose files" : "Choose files",
                      dropzoneText: (e) =>
                        e ? "Drop files to upload" : "Drop CSV files to upload",
                      removeFileAriaLabel: (e) => `Remove ${e}`,
                      limitShowFewer: "Show fewer files",
                      limitShowMore: "Show more files",
                      errorIconAriaLabel: "Error",
                    }}
                  />

                  <ColumnLayout columns={2}>
                    <Button
                      variant="primary"
                      loading={uploading}
                      disabled={files.length === 0 || uploading}
                      onClick={handleUpload}
                    >
                      Upload Files
                    </Button>
                  </ColumnLayout>
                </SpaceBetween>
              ),
            },
          ]}
        />
      </SpaceBetween>
    </Container>
  );
};

export default FileManager;
