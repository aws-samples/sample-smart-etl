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
import React, { useState } from "react";

interface CreateTableModalProps {
  visible: boolean;
  onDismiss: () => void;
  onSubmit: (tableData: {
    name: string;
    description?: string;
    constraints?: {
      require_primary_key: boolean;
      allow_duplicates: boolean;
    };
  }) => void;
}

const CreateTableModal: React.FC<CreateTableModalProps> = ({
  visible,
  onDismiss,
  onSubmit,
}) => {
  const [tableName, setTableName] = useState("");
  const [description, setDescription] = useState("");
  const [requirePrimaryKey, setRequirePrimaryKey] = useState(true);
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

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
      await onSubmit({
        name: tableName.trim(),
        description: description.trim() || undefined,
        constraints: {
          require_primary_key: requirePrimaryKey,
          allow_duplicates: allowDuplicates,
        },
      });

      // Reset form
      setTableName("");
      setDescription("");
      setRequirePrimaryKey(true);
      setAllowDuplicates(false);
      setErrors({});
    } catch (error) {
      console.error("Error creating table:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleDismiss = () => {
    setTableName("");
    setDescription("");
    setRequirePrimaryKey(true);
    setAllowDuplicates(false);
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
              Create Table
            </Button>
          </SpaceBetween>
        </Box>
      }
      header="Create New Table"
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

          <Box variant="h4">What's Next?</Box>
          <Box color="text-body-secondary">
            After creating the table, you can:
            <ul>
              <li>Add columns with various data types</li>
              <li>Set up primary and foreign key relationships</li>
              <li>Configure constraints and default values</li>
              <li>Create relationships with other tables</li>
            </ul>
          </Box>
        </SpaceBetween>
      </Form>
    </Modal>
  );
};

export default CreateTableModal;
