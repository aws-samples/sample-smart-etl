import {
  Box,
  Button,
  FormField,
  Input,
  Modal,
  Select,
  SpaceBetween,
  Textarea,
  Toggle,
} from "@cloudscape-design/components";
import React, { useState } from "react";
import { v4 as uuidv4 } from "uuid";
import { ColumnAnalysis } from "../../types/source";

interface RuleEditorProps {
  visible: boolean;
  onDismiss: () => void;
  onSubmit: (rule: any) => void;
  initialRule?: any;
  columns: ColumnAnalysis[];
}

const RuleEditor: React.FC<RuleEditorProps> = ({
  visible,
  onDismiss,
  onSubmit,
  initialRule,
  columns,
}) => {
  const defaultRule = {
    rule_id: `rule-${uuidv4()}`,
    rule_type: "null_replacement",
    rule_description: "",
    column_target: "",
    parameters: { new_value: "" },
    enabled: true,
  };

  const [rule, setRule] = useState<any>(initialRule || defaultRule);

  const handleSubmit = () => {
    if (!rule.rule_type || !rule.rule_description) {
      return;
    }

    onSubmit(rule);
    onDismiss();
  };

  const renderParametersForm = () => {
    switch (rule.rule_type) {
      case "null_replacement":
        return (
          <FormField label="Replacement Value">
            <Input
              value={rule.parameters?.new_value || ""}
              onChange={({ detail }) =>
                setRule({
                  ...rule,
                  parameters: { ...rule.parameters, new_value: detail.value },
                })
              }
              placeholder="Value to replace nulls with"
            />
          </FormField>
        );

      case "data_conversion":
        return (
          <FormField label="Target Data Type">
            <Select
              selectedOption={
                rule.parameters?.data_type
                  ? {
                      label: rule.parameters.data_type,
                      value: rule.parameters.data_type,
                    }
                  : null
              }
              onChange={({ detail }) =>
                setRule({
                  ...rule,
                  parameters: {
                    ...rule.parameters,
                    data_type: detail.selectedOption?.value,
                  },
                })
              }
              options={[
                { label: "Integer", value: "integer" },
                { label: "Float", value: "float" },
                { label: "String", value: "string" },
                { label: "Date", value: "date" },
                { label: "Boolean", value: "boolean" },
              ]}
              placeholder="Select target data type"
            />
          </FormField>
        );

      case "text_cleaning":
        return (
          <SpaceBetween direction="vertical" size="m">
            <FormField label="Operation">
              <Select
                selectedOption={
                  rule.parameters?.operation
                    ? {
                        label: rule.parameters.operation,
                        value: rule.parameters.operation,
                      }
                    : null
                }
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      operation: detail.selectedOption?.value,
                    },
                  })
                }
                options={[
                  { label: "Lowercase", value: "lowercase" },
                  { label: "Uppercase", value: "uppercase" },
                  { label: "Strip", value: "strip" },
                  {
                    label: "Remove Special Characters",
                    value: "remove_special_chars",
                  },
                ]}
                placeholder="Select operation"
              />
            </FormField>

            {rule.parameters?.operation === "remove_special_chars" && (
              <FormField label="Pattern (Regex)">
                <Input
                  value={rule.parameters?.pattern || ""}
                  onChange={({ detail }) =>
                    setRule({
                      ...rule,
                      parameters: { ...rule.parameters, pattern: detail.value },
                    })
                  }
                  placeholder="Regular expression pattern (e.g., [^a-zA-Z0-9\\s])"
                />
              </FormField>
            )}
          </SpaceBetween>
        );

      case "function_based":
        return (
          <SpaceBetween direction="vertical" size="m">
            <FormField label="Function Name">
              <Input
                value={rule.parameters?.function_name || ""}
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      function_name: detail.value,
                    },
                  })
                }
                placeholder="Name of the function"
              />
            </FormField>

            <FormField label="Function Code">
              <Textarea
                value={rule.parameters?.function_code || ""}
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      function_code: detail.value,
                    },
                  })
                }
                placeholder="Python function code"
                rows={10}
              />
            </FormField>

            <FormField label="Column Parameters">
              <Textarea
                value={rule.parameters?.column_parameters?.join(", ") || ""}
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      column_parameters: detail.value
                        .split(",")
                        .map((s: string) => s.trim()),
                    },
                  })
                }
                placeholder="Comma-separated list of column names"
              />
            </FormField>

            <FormField label="Target Columns">
              <Textarea
                value={rule.parameters?.target_columns?.join(", ") || ""}
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      target_columns: detail.value
                        .split(",")
                        .map((s: string) => s.trim()),
                    },
                  })
                }
                placeholder="Comma-separated list of target column names"
              />
            </FormField>
          </SpaceBetween>
        );

      case "pandas_apply":
        return (
          <SpaceBetween direction="vertical" size="m">
            <FormField label="Pre-Apply Code">
              <Textarea
                value={rule.parameters?.pre_code || ""}
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      pre_code: detail.value,
                    },
                  })
                }
                placeholder="Optional: Enter any Python code to execute before the apply (e.g., import statements, helper functions)"
                rows={4}
              />
            </FormField>
            <FormField label="Apply Code">
              <Textarea
                value={rule.parameters?.code || ""}
                onChange={({ detail }) =>
                  setRule({
                    ...rule,
                    parameters: {
                      ...rule.parameters,
                      code: detail.value,
                    },
                  })
                }
                placeholder="Enter Python code for pandas DataFrame apply() lambda that'll overwrite the values of this column e.g., lambda x: x['existing_column'] * 2"
                rows={2}
              />
            </FormField>
          </SpaceBetween>
        );

      default:
        return null;
    }
  };

  const getDefaultParameters = (ruleType: string) => {
    switch (ruleType) {
      case "null_replacement":
        return { new_value: "" };
      case "data_conversion":
        return { data_type: "string" };
      case "text_cleaning":
        return { operation: "lowercase" };
      case "function_based":
        return {
          function_name: "",
          function_code: "",
          column_parameters: [],
          target_columns: [],
        };
      case "pandas_apply":
        return { pre_code: "", code: "" };
      default:
        return {};
    }
  };

  return (
    <Modal
      visible={visible}
      onDismiss={onDismiss}
      header={initialRule ? "Edit Rule" : "Create Rule"}
      footer={
        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={onDismiss}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSubmit}>
              {initialRule ? "Save Changes" : "Create Rule"}
            </Button>
          </SpaceBetween>
        </Box>
      }
      size="large"
    >
      <SpaceBetween direction="vertical" size="l">
        <FormField label="Rule Type">
          <Select
            selectedOption={
              rule.rule_type
                ? { label: rule.rule_type, value: rule.rule_type }
                : null
            }
            onChange={({ detail }) => {
              const newRuleType = detail.selectedOption?.value;
              setRule({
                ...rule,
                rule_type: newRuleType,
                parameters: getDefaultParameters(newRuleType || ""),
              });
            }}
            options={[
              { label: "Null Replacement", value: "null_replacement" },
              { label: "Data Conversion", value: "data_conversion" },
              { label: "Text Cleaning", value: "text_cleaning" },
              { label: "Function Based", value: "function_based" },
              { label: "Pandas Apply", value: "pandas_apply" },
            ]}
            placeholder="Select rule type"
          />
        </FormField>

        <FormField label="Description">
          <Input
            value={rule.rule_description || ""}
            onChange={({ detail }) =>
              setRule({ ...rule, rule_description: detail.value })
            }
            placeholder="Describe what this rule does"
          />
        </FormField>

        <FormField label="Target Column">
          <Select
            selectedOption={
              rule.column_target
                ? { label: rule.column_target, value: rule.column_target }
                : null
            }
            onChange={({ detail }) =>
              setRule({
                ...rule,
                column_target: detail.selectedOption?.value || null,
              })
            }
            options={columns.map((col) => ({
              label: col.name,
              value: col.name,
            }))}
            placeholder="Select target column (leave empty for all columns)"
          />
        </FormField>

        {renderParametersForm()}

        <FormField label="Rule Status">
          <Toggle
            checked={rule.enabled || false}
            onChange={({ detail }) =>
              setRule({ ...rule, enabled: detail.checked })
            }
          >
            Enable this rule
          </Toggle>
        </FormField>
      </SpaceBetween>
    </Modal>
  );
};

export default RuleEditor;
