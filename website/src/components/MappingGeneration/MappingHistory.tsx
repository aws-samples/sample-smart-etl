import {
  Alert,
  Box,
  Button,
  Container,
  Header,
  Modal,
  SpaceBetween,
  StatusIndicator,
  Table,
} from "@cloudscape-design/components";
import React, { useState } from "react";

interface MappingVersion {
  version_id: string;
  created_at: string;
  overall_quality_score: number;
  notes: string;
  is_current: boolean;
}

const MappingHistory: React.FC = () => {
  const [versions, setVersions] = useState<MappingVersion[]>([]);
  const [showCompareModal, setShowCompareModal] = useState(false);
  const [selectedVersions, setSelectedVersions] = useState<string[]>([]);

  const getStatusIndicator = (version: MappingVersion) => {
    if (version.is_current) {
      return <StatusIndicator type="success">Current</StatusIndicator>;
    }
    return <StatusIndicator type="stopped">Previous</StatusIndicator>;
  };

  const handleCompareVersions = () => {
    if (selectedVersions.length === 2) {
      setShowCompareModal(true);
    }
  };

  const handleRevertToVersion = (versionId: string) => {
    // TODO: Implement revert functionality
    console.log("Reverting to version:", versionId);
  };

  return (
    <SpaceBetween size="l">
      <Container
        header={
          <Header
            variant="h3"
            description="Track and compare different versions of your mappings"
            actions={
              <Button
                onClick={handleCompareVersions}
                disabled={selectedVersions.length !== 2}
              >
                Compare Selected
              </Button>
            }
          >
            Mapping Version History
          </Header>
        }
      >
        <Table
          columnDefinitions={[
            {
              id: "version_id",
              header: "Version ID",
              cell: (item) => item.version_id.substring(0, 8),
            },
            {
              id: "status",
              header: "Status",
              cell: (item) => getStatusIndicator(item),
            },
            {
              id: "quality_score",
              header: "Quality Score",
              cell: (item) =>
                `${Math.round(item.overall_quality_score * 100)}%`,
            },
            {
              id: "notes",
              header: "Notes",
              cell: (item) => (
                <Box variant="span" fontSize="body-s">
                  {item.notes || "No notes"}
                </Box>
              ),
            },
            {
              id: "created_at",
              header: "Created",
              cell: (item) => new Date(item.created_at).toLocaleString(),
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item) => (
                <SpaceBetween direction="horizontal" size="xs">
                  <Button
                    variant="link"
                    onClick={() => handleRevertToVersion(item.version_id)}
                    disabled={item.is_current}
                  >
                    Revert
                  </Button>
                  <Button variant="link">View Details</Button>
                </SpaceBetween>
              ),
            },
          ]}
          items={versions}
          selectionType="multi"
          selectedItems={versions.filter((v) =>
            selectedVersions.includes(v.version_id)
          )}
          onSelectionChange={({ detail }) => {
            setSelectedVersions(
              detail.selectedItems.map((item) => item.version_id)
            );
          }}
          empty={
            <Box textAlign="center" color="inherit">
              <b>No mapping versions available</b>
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                Create your first mapping to see version history here.
              </Box>
            </Box>
          }
        />
      </Container>

      <Modal
        visible={showCompareModal}
        onDismiss={() => setShowCompareModal(false)}
        header="Compare Mapping Versions"
        size="large"
        footer={
          <Box float="right">
            <Button onClick={() => setShowCompareModal(false)}>Close</Button>
          </Box>
        }
      >
        <Alert type="info">
          Version comparison functionality will be implemented here.
        </Alert>
      </Modal>
    </SpaceBetween>
  );
};

export default MappingHistory;
