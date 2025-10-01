import {
  Box,
  Button,
  Checkbox,
  Form,
  FormField,
  Input,
  Modal,
  Select,
  SpaceBetween,
  Textarea,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { Column, ColumnType } from "../../../types/schema";
import { normalizeColumnType } from "../utils/columnTypeNormalizer";

interface EditColumnModalProps {
  visible: boolean;
  column: Column;
  onDismiss: () => void;
  onSubmit: (updatedColumn: Column) => void;
}

const EditColumnModal: React.FC<EditColumnModalProps> = ({
  visible,
  column,
  onDismiss,
  onSubmit,
}) => {
  const [columnName, setColumnName] = useState("");
  const [columnType, setColumnType] = useState<ColumnType>("string");
  const [description, setDescription] = useState("");
  const [nullable, setNullable] = useState(true);
  const [mandatory, setMandatory] = useState(false);
  const [primaryKey, setPrimaryKey] = useState(false);
  const [foreignKey, setForeignKey] = useState(false);
  const [unique, setUnique] = useState(false);
  const [defaultValue, setDefaultValue] = useState("");
  const [maxLength, setMaxLength] = useState("");
  const [precision, setPrecision] = useState("");
  const [scale, setScale] = useState("");
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Initialize form with column data
  useEffect(() => {
    if (column) {
      setColumnName(column.name);
      setColumnType((column.display_type || column.type) as ColumnType);
      setDescription(column.description || "");
      setNullable(column.nullable ?? true);
      setMandatory(column.mandatory ?? false);
      setPrimaryKey(column.constraints?.primary_key ?? false);
      setForeignKey(column.constraints?.foreign_key ?? false);
      setUnique(column.constraints?.unique ?? false);
      setDefaultValue(column.default_value || "");
      setMaxLength(column.constraints?.length?.toString() || "");
      setPrecision(column.constraints?.precision?.toString() || "");
      setScale(column.constraints?.scale?.toString() || "");
    }
  }, [column]);

  const columnTypeOptions = [
    // String types
    { label: "VARCHAR - Variable-length string", value: "varchar" },
    { label: "TEXT - Long text", value: "text" },
    { label: "CHAR - Fixed-length string", value: "char" },

    // Numeric types
    { label: "INT - Integer", value: "integer" },
    { label: "BIGINT - Big integer", value: "bigint" },
    { label: "DECIMAL - Decimal number", value: "decimal" },
    { label: "FLOAT - Floating point", value: "float" },
    { label: "DOUBLE - Double precision", value: "double" },

    // Date/Time types
    { label: "DATE - Date only", value: "date" },
    { label: "DATETIME - Date and time", value: "datetime" },
    { label: "TIMESTAMP - Timestamp", value: "timestamp" },
    { label: "TIME - Time only", value: "time" },

    // Other types
    { label: "BOOLEAN - True/false", value: "boolean" },
    { label: "JSON - JSON data", value: "json" },
    { label: "UUID - Unique identifier", value: "uuid" },
    { label: "ENUM - Enumerated values", value: "enum" },
  ];

  const validateForm = () => {
    const newErrors: Record<string, string> = {};

    if (!columnName.trim()) {
      newErrors.name = "Column name is required";
    } else if (!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(columnName.trim())) {
      newErrors.name =
        "Column name must start with a letter and contain only letters, numbers, and underscores";
    }

    if (primaryKey && nullable) {
      newErrors.nullable = "Primary key columns cannot be nullable";
    }

    if (maxLength && isNaN(Number(maxLength))) {
      newErrors.maxLength = "Max length must be a number";
    }

    if (precision && isNaN(Number(precision))) {
      newErrors.precision = "Precision must be a number";
    }

    if (scale && isNaN(Number(scale))) {
      newErrors.scale = "Scale must be a number";
    }

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSubmit = async () => {
    if (!validateForm()) return;

    setLoading(true);
    try {
      const updatedColumn: Column = {
        ...column,
        name: columnName.trim(),
        type: normalizeColumnType(columnType),
        display_type: columnType,
        description: description.trim() || undefined,
        nullable: primaryKey ? false : nullable, // Primary keys cannot be nullable
        mandatory,
        constraints: {
          ...column.constraints,
          primary_key: primaryKey,
          foreign_key: foreignKey,
          unique: unique || primaryKey, // Primary keys are always unique
          length: maxLength ? parseInt(maxLength) : undefined,
          precision: precision ? parseInt(precision) : undefined,
          scale: scale ? parseInt(scale) : undefined,
        },
        default_value: defaultValue.trim() || undefined,
      };

      await onSubmit(updatedColumn);
    } catch (error) {
      console.error("Error updating column:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleDismiss = () => {
    setErrors({});
    onDismiss();
  };

  const isStringType = ["varchar", "char", "text"].includes(columnType);
  const isNumericType = ["decimal", "float", "double"].includes(columnType);

  return (
    <Modal
      onDismiss={handleDismiss}
      visible={visible}
      closeAriaLabel="Close modal"
      size="large"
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
              disabled={!columnName.trim()}
            >
              Update Column
            </Button>
          </SpaceBetween>
        </Box>
      }
      header={`Edit Column: ${column?.name}`}
    >
      <Form>
        <SpaceBetween direction="vertical" size="l">
          <FormField
            label="Column Name"
            constraintText="Use letters, numbers, and underscores. Must start with a letter."
            errorText={errors.name}
          >
            <Input
              value={columnName}
              onChange={({ detail }) => setColumnName(detail.value)}
              placeholder="e.g., user_id, first_name, created_at"
              invalid={!!errors.name}
            />
          </FormField>

          <FormField
            label="Data Type"
            constraintText="Choose the appropriate data type for this column"
          >
            <Select
              selectedOption={
                columnTypeOptions.find((opt) => opt.value === columnType) ||
                null
              }
              onChange={({ detail }) =>
                setColumnType(detail.selectedOption.value as ColumnType)
              }
              options={columnTypeOptions}
            />
          </FormField>

          <FormField
            label="Description"
            constraintText="Optional description of what this column represents"
          >
            <Textarea
              value={description}
              onChange={({ detail }) => setDescription(detail.value)}
              placeholder="e.g., Unique identifier for the user"
              rows={2}
            />
          </FormField>

          {/* Data type specific options */}
          {isStringType && (
            <FormField
              label="Max Length"
              constraintText="Maximum number of characters (optional)"
              errorText={errors.maxLength}
            >
              <Input
                value={maxLength}
                onChange={({ detail }) => setMaxLength(detail.value)}
                placeholder="e.g., 255"
                type="number"
                invalid={!!errors.maxLength}
              />
            </FormField>
          )}

          {isNumericType && (
            <SpaceBetween direction="horizontal" size="s">
              <FormField
                label="Precision"
                constraintText="Total number of digits"
                errorText={errors.precision}
              >
                <Input
                  value={precision}
                  onChange={({ detail }) => setPrecision(detail.value)}
                  placeholder="e.g., 10"
                  type="number"
                  invalid={!!errors.precision}
                />
              </FormField>
              <FormField
                label="Scale"
                constraintText="Number of decimal places"
                errorText={errors.scale}
              >
                <Input
                  value={scale}
                  onChange={({ detail }) => setScale(detail.value)}
                  placeholder="e.g., 2"
                  type="number"
                  invalid={!!errors.scale}
                />
              </FormField>
            </SpaceBetween>
          )}

          <FormField
            label="Default Value"
            constraintText="Optional default value for this column"
          >
            <Input
              value={defaultValue}
              onChange={({ detail }) => setDefaultValue(detail.value)}
              placeholder="e.g., 0, 'N/A', NOW()"
            />
          </FormField>

          <FormField label="Column Properties">
            <SpaceBetween direction="vertical" size="s">
              <Checkbox
                checked={primaryKey}
                onChange={({ detail }) => {
                  setPrimaryKey(detail.checked);
                  if (detail.checked) {
                    setNullable(false);
                    setUnique(true);
                  }
                }}
              >
                Primary Key
                <Box variant="small" color="text-body-secondary">
                  This column uniquely identifies each row
                </Box>
              </Checkbox>

              <Checkbox
                checked={foreignKey}
                onChange={({ detail }) => setForeignKey(detail.checked)}
              >
                Foreign Key
                <Box variant="small" color="text-body-secondary">
                  This column references another table
                </Box>
              </Checkbox>

              <Checkbox
                checked={unique}
                onChange={({ detail }) => setUnique(detail.checked)}
                disabled={primaryKey}
              >
                Unique
                <Box variant="small" color="text-body-secondary">
                  All values in this column must be unique
                </Box>
              </Checkbox>

              <Checkbox
                checked={!nullable}
                onChange={({ detail }) => setNullable(!detail.checked)}
                disabled={primaryKey}
              >
                Required (NOT NULL)
                <Box variant="small" color="text-body-secondary">
                  This column cannot contain empty values
                </Box>
              </Checkbox>

              <Checkbox
                checked={mandatory}
                onChange={({ detail }) => setMandatory(detail.checked)}
              >
                Business Mandatory
                <Box variant="small" color="text-body-secondary">
                  This field is required for business logic
                </Box>
              </Checkbox>
            </SpaceBetween>
          </FormField>

          {errors.nullable && (
            <Box color="text-status-error">{errors.nullable}</Box>
          )}
        </SpaceBetween>
      </Form>
    </Modal>
  );
};

export default EditColumnModal;
