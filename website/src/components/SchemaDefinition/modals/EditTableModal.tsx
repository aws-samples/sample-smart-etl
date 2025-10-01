import {
  Box,
  Button,
  Checkbox,
  Form,
  FormField,
  Input,
  Modal,
  SpaceBetween,
  Textarea,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { VisualTable } from "../../../types/schema";

interface EditTableModalProps {
  visible: boolean;
  table: VisualTable;
  onDismiss: () => void;
  onSubmit: (updatedTable: VisualTable) => void;
}

const EditTableModal: React.FC<EditTableModalProps> = ({
  visible,
  table,
  onDismiss,
  onSubmit,
}) => {
  const [tableName, setTableName] = useState("");
  const [description, setDescription] = useState("");
  const [requirePrimaryKey, setRequirePrimaryKey] = useState(true);
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Initialize form with table data
  useEffect(() => {
    if (table) {
      setTableName(table.name);
      setDescription(table.description || "");
      setRequirePrimaryKey(table.constraints?.require_primary_key ?? true);
      setAllowDuplicates(table.constraints?.allow_duplicates ?? false);
    }
  }, [table]);

  const validateForm = () => {
    const newErrors: Record<string, string> = {};

    if (!tableName.trim()) {
      newErrors.name = "Table name is required";
    } else if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(tableName.trim())) {
      newErrors.name =
        "Table name must start with a letter and contain only letters, numbers, and underscores";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;

    setLoading(true);
    try {
      const updatedTable: VisualTable = {
        ...table,
        name: tableName.trim(),
        description: description.trim() || undefined,
        constraints: {
          ...table.constraints,
          require_primary_key: requirePrimaryKey,
          allow_duplicates: allowDuplicates,
        },
      };

      await onSubmit(updatedTable);
    } catch (error) {
      console.error("Error updating table:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleDismiss = () => {
    setErrors({});
    onDismiss();
  };

  return (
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
              disabled={!tableName.trim()}
            >
              Update Table
            </Button>
          </SpaceBetween>
        </Box>
      }
      header={`Edit Table: ${table?.name}`}
    >
      <Form>
        <SpaceBetween direction="vertical" size="l">
          <FormField
            label="Table Name"
            constraintText="Use letters, numbers, and underscores. Must start with a letter."
            errorText={errors.name}
          >
            <Input
              value={tableName}
              onChange={({ detail }) => setTableName(detail.value)}
              placeholder="e.g., customers, orders, user_profiles"
              invalid={!!errors.name}
            />
          </FormField>

          <FormField
            label="Description"
            constraintText="Optional description of what this table represents"
          >
            <Textarea
              value={description}
              onChange={({ detail }) => setDescription(detail.value)}
              placeholder="e.g., Stores customer information including contact details and preferences"
              rows={3}
            />
          </FormField>

          <FormField label="Table Constraints">
            <SpaceBetween direction="vertical" size="s">
              <Checkbox
                checked={requirePrimaryKey}
                onChange={({ detail }) => setRequirePrimaryKey(detail.checked)}
              >
                Require Primary Key
                <Box variant="small" color="text-body-secondary">
                  Table must have at least one primary key column
                </Box>
              </Checkbox>

              <Checkbox
                checked={allowDuplicates}
                onChange={({ detail }) => setAllowDuplicates(detail.checked)}
              >
                Allow Duplicate Rows
                <Box variant="small" color="text-body-secondary">
                  Allow identical rows in this table (useful for log tables)
                </Box>
              </Checkbox>
            </SpaceBetween>
          </FormField>

          <Box variant="h4">Table Information</Box>
          <SpaceBetween direction="vertical" size="s">
            <Box>
              <strong>Table ID:</strong> {table?.table_id}
            </Box>
            <Box>
              <strong>Columns:</strong> {table?.columns?.length || 0}
            </Box>
            <Box>
              <strong>Relationships:</strong>{" "}
              {table?.relationships?.length || 0}
            </Box>
          </SpaceBetween>
        </SpaceBetween>
      </Form>
    </Modal>
  );
};

export default EditTableModal;
