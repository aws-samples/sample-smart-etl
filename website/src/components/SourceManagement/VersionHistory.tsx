import React, { useState } from "react";
import {
  Container,
  Header,
  SpaceBetween,
  Table,
  Box,
  Badge,
  ColumnLayout,
  ProgressBar,
  Button,
  Modal,
  Alert,
} from "@cloudscape-design/components";
import { useAnalysis } from "./contexts/AnalysisContext";
import { FileVersion } from "../../types/source";
import DataPreview from "./DataPreview";
import { exportYamlConfig } from "./utils/yamlExporter";

interface VersionHistoryProps {
  fileId: string;
}

const VersionHistory: React.FC<VersionHistoryProps> = ({ fileId }) => {
  const { state } = useAnalysis();
  const versions = state.fileVersions[fileId] || [];
  const [selectedVersion, setSelectedVersion] = useState<FileVersion | null>(
    null
  );
  const [showPreviewModal, setShowPreviewModal] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);

  const handleExportYaml = () => {
    try {
      setExportError(null);

      // Export the complete configuration for all files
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

  if (versions.length === 0) {
    return (
      <Container
        header={
          <Header variant="h2" description="History of processed versions">
            Version History
          </Header>
        }
      >
        <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
          <Box variant="h4">No versions available</Box>
          <Box variant="p">
            Apply preprocessing rules to create versions of your data.
          </Box>
        </Box>
      </Container>
    );
  }

  // Get the latest version
  const latestVersion = versions[versions.length - 1];

  const handleViewVersion = (version: FileVersion) => {
    setSelectedVersion(version);
    setShowPreviewModal(true);
  };

  return (
    <SpaceBetween size="l">
      <Container
        header={
          <Header
            variant="h2"
            description="Latest version details"
            actions={
              <Button iconName="download" onClick={handleExportYaml}>
                Export YAML Config
              </Button>
            }
          >
            Current Version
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
          <ColumnLayout columns={3} variant="text-grid">
            <div>
              <Box variant="awsui-key-label">Version ID</Box>
              <div>{latestVersion.version_id}</div>
            </div>
            <div>
              <Box variant="awsui-key-label">Created At</Box>
              <div>{new Date(latestVersion.created_at).toLocaleString()}</div>
            </div>
            <div>
              <Box variant="awsui-key-label">Quality Score</Box>
              <ProgressBar
                value={latestVersion.quality_score}
                label={`${latestVersion.quality_score.toFixed(1)}%`}
              />
            </div>
            <div>
              <Box variant="awsui-key-label">Applied Rules</Box>
              <div>
                {latestVersion.applied_rules.length === 0 ? (
                  <i>Preprocessing skipped - Data met quality standards</i>
                ) : (
                  `${latestVersion.applied_rules.length} rules`
                )}
              </div>
            </div>
          </ColumnLayout>

          <DataPreview
            fileUrl={latestVersion.file_path}
            fileName={
              state.sourceFiles.find((f) => f.file_id === fileId)?.file_name ||
              "Unknown"
            }
            versionId={latestVersion.version_id}
          />
        </SpaceBetween>
      </Container>

      <Container
        header={
          <Header variant="h2" description="History of processed versions">
            Version History
          </Header>
        }
      >
        <Table
          columnDefinitions={[
            {
              id: "version_id",
              header: "Version",
              cell: (item) => item.version_id,
            },
            {
              id: "created_at",
              header: "Created At",
              cell: (item) => new Date(item.created_at).toLocaleString(),
            },
            {
              id: "quality_score",
              header: "Quality Score",
              cell: (item) => (
                <Badge
                  color={
                    item.quality_score >= 90
                      ? "green"
                      : item.quality_score >= 70
                      ? "blue"
                      : "red"
                  }
                >
                  {item.quality_score.toFixed(1)}%
                </Badge>
              ),
            },
            {
              id: "applied_rules",
              header: "Applied Rules",
              cell: (item) =>
                item.applied_rules.length === 0
                  ? "Preprocessing skipped"
                  : `${item.applied_rules.length} rules`,
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item) => (
                <Button onClick={() => handleViewVersion(item)}>
                  View Data
                </Button>
              ),
            },
          ]}
          items={versions}
          trackBy="version_id"
          sortingDisabled
        />
      </Container>

      {selectedVersion && (
        <Modal
          visible={showPreviewModal}
          onDismiss={() => setShowPreviewModal(false)}
          size="max"
          header={`Version ${selectedVersion.version_id} Preview`}
        >
          <DataPreview
            fileUrl={selectedVersion.file_path}
            fileName={
              state.sourceFiles.find((f) => f.file_id === fileId)?.file_name ||
              "Unknown"
            }
            versionId={selectedVersion.version_id}
          />
        </Modal>
      )}
    </SpaceBetween>
  );
};

export default VersionHistory;
