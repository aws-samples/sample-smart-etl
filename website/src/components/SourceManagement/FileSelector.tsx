import {
  Box,
  Container,
  Header,
  Select,
  SpaceBetween,
  StatusIndicator,
} from "@cloudscape-design/components";
import React from "react";
import { SourceFile } from "../../types/source";
import { useAnalysis } from "./contexts/AnalysisContext";

interface FileSelectorProps {
  onFileChange?: (fileId: string) => void;
}

const FileSelector: React.FC<FileSelectorProps> = ({ onFileChange }) => {
  const { state, dispatch } = useAnalysis();

  const handleFileChange = (fileId: string) => {
    dispatch({
      type: "SET_CURRENT_FILE",
      payload: fileId,
    });

    if (onFileChange) {
      onFileChange(fileId);
    }
  };

  const getFileOptions = () => {
    return state.sourceFiles.map((file) => ({
      label: `${file.file_name} (${getStatusLabel(file)})`,
      value: file.file_id,
      description: `${Math.round(file.file_size / 1024)} KB`,
    }));
  };

  const getStatusLabel = (file: SourceFile) => {
    switch (file.status) {
      case "uploaded":
        return "Uploaded";
      case "analyzing":
        return "Analyzing";
      case "analyzed":
        return "Analyzed";
      case "processing":
        return "Processing";
      case "processed":
        return "Processed";
      case "error":
        return "Error";
      default:
        return "Unknown";
    }
  };

  const getStatusType = (
    status: string
  ):
    | "success"
    | "error"
    | "info"
    | "warning"
    | "in-progress"
    | "stopped"
    | "pending" => {
    switch (status) {
      case "uploaded":
        return "pending";
      case "analyzing":
        return "in-progress";
      case "analyzed":
        return "success";
      case "processing":
        return "in-progress";
      case "processed":
        return "success";
      case "error":
        return "error";
      default:
        return "pending";
    }
  };

  if (state.sourceFiles.length === 0) {
    return null;
  }

  const currentFile = state.sourceFiles.find(
    (f) => f.file_id === state.currentFileId
  );

  return (
    <Container
      header={
        <Header variant="h2" description="Select a file to work with">
          File Selection
        </Header>
      }
    >
      <SpaceBetween size="m">
        <Select
          selectedOption={
            state.currentFileId
              ? {
                  label: currentFile
                    ? `${currentFile.file_name} (${getStatusLabel(
                        currentFile
                      )})`
                    : "",
                  value: state.currentFileId,
                }
              : null
          }
          onChange={({ detail }) => {
            if (detail.selectedOption && detail.selectedOption.value) {
              handleFileChange(detail.selectedOption.value as string);
            }
          }}
          options={getFileOptions()}
          placeholder="Select a file"
        />

        {currentFile && (
          <Box>
            <SpaceBetween direction="horizontal" size="xs">
              <Box>Status:</Box>
              <StatusIndicator type={getStatusType(currentFile.status)}>
                {getStatusLabel(currentFile)}
              </StatusIndicator>
            </SpaceBetween>
          </Box>
        )}
      </SpaceBetween>
    </Container>
  );
};

export default FileSelector;
