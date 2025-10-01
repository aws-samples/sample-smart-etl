import {
  Alert,
  Box,
  Button,
  Form,
  FormField,
  Input,
  Modal,
  Select,
  SpaceBetween,
} from "@cloudscape-design/components";
import React, { useMemo, useState } from "react";
import { Connection } from "reactflow";
import { RelationshipType, Schema } from "../../../types/schema";

interface CreateRelationshipModalProps {
  visible: boolean;
  connection: Connection;
  schema: Schema;
  onDismiss: () => void;
  onSubmit: (relationshipData: {
    name?: string;
    type: RelationshipType;
    on_delete?: string;
    on_update?: string;
  }) => void;
}

const CreateRelationshipModal: React.FC<CreateRelationshipModalProps> = ({
  visible,
  connection,
  schema,
  onDismiss,
  onSubmit,
}) => {
  const [relationshipName, setRelationshipName] = useState("");
  const [relationshipType, setRelationshipType] =
    useState<RelationshipType>("many-to-one");
  const [onDelete, setOnDelete] = useState("RESTRICT");
  const [onUpdate, setOnUpdate] = useState("RESTRICT");
  const [loading, setLoading] = useState(false);

  // Get source and target table/column information
  const connectionInfo = useMemo(() => {
    if (!connection.source || !connection.target) return null;

    const sourceTable = schema.tables.find(
      (t) => t.table_id === connection.source
    );
    const targetTable = schema.tables.find(
      (t) => t.table_id === connection.target
    );

    const sourceColumn = sourceTable?.columns.find(
      (c) => c.column_id === connection.sourceHandle
    );
    const targetColumn = targetTable?.columns.find(
      (c) => c.column_id === connection.targetHandle
    );

    return {
      sourceTable,
      targetTable,
      sourceColumn,
      targetColumn,
    };
  }, [connection, schema]);

  const relationshipTypeOptions = [
    {
      label: "Many-to-One (∞:1)",
      value: "many-to-one",
      description: "Multiple records in source relate to one record in target",
    },
    {
      label: "One-to-Many (1:∞)",
      value: "one-to-many",
      description: "One record in source relates to multiple records in target",
    },
    {
      label: "One-to-One (1:1)",
      value: "one-to-one",
      description:
        "One record in source relates to exactly one record in target",
    },
    {
      label: "Many-to-Many (∞:∞)",
      value: "many-to-many",
      description: "Multiple records in both tables relate to each other",
    },
  ];

  const constraintOptions = [
    {
      label: "RESTRICT - Prevent deletion/update if references exist",
      value: "RESTRICT",
    },
    {
      label: "CASCADE - Delete/update related records automatically",
      value: "CASCADE",
    },
    { label: "SET NULL - Set foreign key to NULL", value: "SET NULL" },
    {
      label: "NO ACTION - Do nothing (may cause constraint violation)",
      value: "NO ACTION",
    },
  ];

  const handleSubmit = async () => {
    setLoading(true);
    try {
      await onSubmit({
        name: relationshipName.trim() || undefined,
        type: relationshipType,
        on_delete: onDelete,
        on_update: onUpdate,
      });
    } catch (error) {
      console.error("Error creating relationship:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleDismiss = () => {
    setRelationshipName("");
    setRelationshipType("many-to-one");
    setOnDelete("RESTRICT");
    setOnUpdate("RESTRICT");
    onDismiss();
  };

  if (!connectionInfo) {
    return (
      <Modal
        onDismiss={handleDismiss}
        visible={visible}
        closeAriaLabel="Close modal"
        header="Create Relationship"
      >
        <Alert type="error">
          Unable to determine source and target tables. Please try again.
        </Alert>
      </Modal>
    );
  }

  const { sourceTable, targetTable, sourceColumn, targetColumn } =
    connectionInfo;

  return (
    <div style={{ zIndex: 9999, position: "relative" }}>
      <Modal
        onDismiss={handleDismiss}
        visible={visible}
        closeAriaLabel="Close modal"
        size="medium"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="link" onClick={handleDismiss}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleSubmit}
                loading={loading}
              >
                Create Relationship
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Create Table Relationship"
      >
        <Form>
          <SpaceBetween direction="vertical" size="l">
            <Alert type="info">
              <SpaceBetween direction="vertical" size="s">
                <Box>
                  <strong>Source:</strong> {sourceTable?.name}.
                  {sourceColumn?.name} ({sourceColumn?.type})
                </Box>
                <Box>
                  <strong>Target:</strong> {targetTable?.name}.
                  {targetColumn?.name} ({targetColumn?.type})
                </Box>
              </SpaceBetween>
            </Alert>

            <FormField
              label="Relationship Name"
              constraintText="Optional name to describe this relationship"
            >
              <Input
                value={relationshipName}
                onChange={({ detail }) => setRelationshipName(detail.value)}
                placeholder={`${sourceTable?.name}_to_${targetTable?.name}`}
              />
            </FormField>

            <FormField
              label="Relationship Type"
              constraintText="Choose the type of relationship between the tables"
            >
              <Select
                selectedOption={
                  relationshipTypeOptions.find(
                    (opt) => opt.value === relationshipType
                  ) || null
                }
                onChange={({ detail }) =>
                  setRelationshipType(
                    detail.selectedOption.value as RelationshipType
                  )
                }
                options={relationshipTypeOptions.map((opt) => ({
                  label: opt.label,
                  value: opt.value,
                  description: opt.description,
                }))}
              />
            </FormField>

            <FormField
              label="On Delete Action"
              constraintText="What happens when a referenced record is deleted"
            >
              <Select
                selectedOption={
                  constraintOptions.find((opt) => opt.value === onDelete) ||
                  null
                }
                onChange={({ detail }) =>
                  setOnDelete(detail.selectedOption.value || "RESTRICT")
                }
                options={constraintOptions}
              />
            </FormField>

            <FormField
              label="On Update Action"
              constraintText="What happens when a referenced record is updated"
            >
              <Select
                selectedOption={
                  constraintOptions.find((opt) => opt.value === onUpdate) ||
                  null
                }
                onChange={({ detail }) =>
                  setOnUpdate(detail.selectedOption.value || "RESTRICT")
                }
                options={constraintOptions}
              />
            </FormField>

            <Box variant="h4">Relationship Examples</Box>
            <SpaceBetween direction="vertical" size="s">
              <Box>
                <strong>Many-to-One:</strong> Orders → Customer (many orders
                belong to one customer)
              </Box>
              <Box>
                <strong>One-to-Many:</strong> Customer → Orders (one customer
                has many orders)
              </Box>
              <Box>
                <strong>One-to-One:</strong> User → Profile (one user has one
                profile)
              </Box>
              <Box>
                <strong>Many-to-Many:</strong> Students ↔ Courses (requires
                junction table)
              </Box>
            </SpaceBetween>
          </SpaceBetween>
        </Form>
      </Modal>
    </div>
  );
};

export default CreateRelationshipModal;
