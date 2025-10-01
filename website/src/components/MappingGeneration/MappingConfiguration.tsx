import {
  Box,
  Button,
  Container,
  FormField,
  Header,
  Modal,
  Select,
  SpaceBetween,
  StatusIndicator,
  Table,
  Textarea,
} from "@cloudscape-design/components";
import React, { useState } from "react";

interface ColumnMapping {
  target_column_id: string;
  target_column_name: string;
  transformation_type: string;
  natural_language_rule: string;
  source_inputs: any[];
  confidence_score: number;
}

const MappingConfiguration: React.FC = () => {
  const [mappings, setMappings] = useState<ColumnMapping[]>([]);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedMapping, setSelectedMapping] = useState<ColumnMapping | null>(
    null
  );

  const transformationTypes = [
    { label: "Direct Mapping", value: "direct" },
    { label: "Derived Mapping", value: "derived" },
    { label: "Constant Value", value: "constant" },
    { label: "Multi-Source", value: "multi_source" },
    { label: "Lookup", value: "lookup" },
    { label: "Custom Function", value: "custom_function" },
  ];

  const getConfidenceIndicator = (score: number) => {
    if (score >= 0.8)
      return (
        <StatusIndicator type="success">
          High ({Math.round(score * 100)}%)
        </StatusIndicator>
      );
    if (score >= 0.6)
      return (
        <StatusIndicator type="warning">
          Medium ({Math.round(score * 100)}%)
        </StatusIndicator>
      );
    return (
      <StatusIndicator type="error">
        Low ({Math.round(score * 100)}%)
      </StatusIndicator>
    );
  };

  return (
    <SpaceBetween size="l">
      <Container
        header={
          <Header
            variant="h3"
            description="Configure mappings from source to target columns"
            actions={
              <Button onClick={() => setShowEditModal(true)}>
                Add Manual Mapping
              </Button>
            }
          >
            Target Column Mappings
          </Header>
        }
      >
        <Table
          columnDefinitions={[
            {
              id: "target_column",
              header: "Target Column",
              cell: (item) => item.target_column_name,
            },
            {
              id: "transformation_type",
              header: "Transformation Type",
              cell: (item) => item.transformation_type,
            },
            {
              id: "natural_language_rule",
              header: "Natural Language Rule",
              cell: (item) => (
                <Box variant="span" fontSize="body-s">
                  {item.natural_language_rule || "No rule specified"}
                </Box>
              ),
            },
            {
              id: "confidence",
              header: "AI Confidence",
              cell: (item) => getConfidenceIndicator(item.confidence_score),
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item) => (
                <Button
                  variant="link"
                  onClick={() => {
                    setSelectedMapping(item);
                    setShowEditModal(true);
                  }}
                >
                  Edit
                </Button>
              ),
            },
          ]}
          items={mappings}
          empty={
            <Box textAlign="center" color="inherit">
              <b>No mappings configured</b>
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                Generate initial mappings or add manual mappings to get started.
              </Box>
            </Box>
          }
        />
      </Container>

      <Modal
        visible={showEditModal}
        onDismiss={() => {
          setShowEditModal(false);
          setSelectedMapping(null);
        }}
        header={selectedMapping ? "Edit Mapping" : "Add Manual Mapping"}
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => {
                  setShowEditModal(false);
                  setSelectedMapping(null);
                }}
              >
                Cancel
              </Button>
              <Button variant="primary">
                {selectedMapping ? "Update" : "Add"} Mapping
              </Button>
            </SpaceBetween>
          </Box>
        }
      >
        <SpaceBetween direction="vertical" size="l">
          <FormField label="Transformation Type">
            <Select
              selectedOption={null}
              onChange={() => {}}
              options={transformationTypes}
              placeholder="Choose transformation type"
            />
          </FormField>

          <FormField
            label="Natural Language Rule"
            description="Describe how this target column should be populated"
          >
            <Textarea
              value=""
              onChange={() => {}}
              placeholder="e.g., Combine first name and last name from customer file, capitalize each word"
              rows={3}
            />
          </FormField>
        </SpaceBetween>
      </Modal>
    </SpaceBetween>
  );
};

export default MappingConfiguration;
