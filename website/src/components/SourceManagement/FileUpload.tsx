import {
  Alert,
  Box,
  Button,
  FileUpload as CloudscapeFileUpload,
  Container,
  Header,
  SpaceBetween,
  StatusIndicator,
  Table,
} from "@cloudscape-design/components";
import React, { useState } from "react";
import { useParams } from "react-router-dom";
import { useAnalysis } from "./contexts/AnalysisContext";
import analysisService from "./services/analysisService";
import fileStorageService from "./services/fileStorageService";

const FileUpload: React.FC = () => {
  const { migrationId } = useParams<{ migrationId: string }>();
  const { state, dispatch } = useAnalysis();
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = (files: File[]) => {
    setFiles(files);
    setError(null);
  };

  const handleUpload = async () => {
    if (files.length === 0) {
      setError("Please select at least one file to upload.");
      return;
    }

    setUploading(true);
    setError(null);

    try {
      for (const file of files) {
        // Upload the file
        const sourceFile = await analysisService.uploadFile(
          file,
          migrationId || ""
        );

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

  const handleAnalyze = async (fileId: string) => {
    const file = state.sourceFiles.find((f) => f.file_id === fileId);
    if (!file) return;

    // Update file status
    dispatch({
      type: "UPDATE_FILE_STATUS",
      payload: { file_id: fileId, status: "analyzing" },
    });

    try {
      // Get the actual File object from the storage service
      const actualFile = fileStorageService.getFile(fileId);
      if (!actualFile) {
        throw new Error("File not found");
      }

      // Analysis is now handled by the API, not here

      // Update file status
      dispatch({
        type: "UPDATE_FILE_STATUS",
        payload: { file_id: fileId, status: "analyzed" },
      });

      // Set as current file
      dispatch({
        type: "SET_CURRENT_FILE",
        payload: fileId,
      });
    } catch (err) {
      dispatch({
        type: "UPDATE_FILE_STATUS",
        payload: { file_id: fileId, status: "error" },
      });

      setError(
        `Error analyzing file: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }
  };

  const getStatusIndicator = (status: string) => {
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
        return <StatusIndicator type="success">Processed</StatusIndicator>;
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
          description="Upload CSV files for analysis and preprocessing"
        >
          File Upload
        </Header>
      }
    >
      <SpaceBetween size="l">
        {error && <Alert type="error">{error}</Alert>}

        <CloudscapeFileUpload
          onChange={({ detail }) => handleFileChange(detail.value)}
          value={files}
          multiple
          accept=".csv"
          i18nStrings={{
            uploadButtonText: (e) => (e ? "Choose files" : "Choose files"),
            dropzoneText: (e) =>
              e ? "Drop files to upload" : "Drop CSV files to upload",
            removeFileAriaLabel: (e) => `Remove ${e}`,
            limitShowFewer: "Show fewer files",
            limitShowMore: "Show more files",
            errorIconAriaLabel: "Error",
          }}
        />

        <Button
          variant="primary"
          loading={uploading}
          disabled={files.length === 0 || uploading}
          onClick={handleUpload}
        >
          Upload Files
        </Button>

        {state.sourceFiles.length > 0 && (
          <Table
            header={<Header variant="h3">Uploaded Files</Header>}
            columnDefinitions={[
              {
                id: "file_name",
                header: "File Name",
                cell: (item) => item.file_name,
              },
              {
                id: "file_size",
                header: "Size",
                cell: (item) => `${Math.round(item.file_size / 1024)} KB`,
              },
              {
                id: "status",
                header: "Status",
                cell: (item) => getStatusIndicator(item.status),
              },
              {
                id: "actions",
                header: "Actions",
                cell: (item) => (
                  <Button
                    onClick={() => handleAnalyze(item.file_id)}
                    disabled={
                      item.status !== "uploaded" && item.status !== "error"
                    }
                  >
                    Analyze
                  </Button>
                ),
              },
            ]}
            items={state.sourceFiles}
            empty={
              <Box textAlign="center" color="inherit">
                <b>No files</b>
                <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                  No files have been uploaded.
                </Box>
              </Box>
            }
          />
        )}
      </SpaceBetween>
    </Container>
  );
};

export default FileUpload;
