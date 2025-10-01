import {
  Alert,
  Box,
  Button,
  Container,
  FormField,
  Header,
  SpaceBetween,
  Textarea,
} from "@cloudscape-design/components";
import React, { useState } from "react";

interface NaturalLanguageRuleEditorProps {
  targetColumnName: string;
  currentRule: string;
  onRuleChange: (rule: string) => void;
  onSave: () => void;
}

const NaturalLanguageRuleEditor: React.FC<NaturalLanguageRuleEditorProps> = ({
  targetColumnName,
  currentRule,
  onRuleChange,
  onSave,
}) => {
  const [rule, setRule] = useState(currentRule);
  const [showExamples, setShowExamples] = useState(false);

  const exampleRules = [
    "Combine first name and last name from customer file, capitalize each word",
    "Use email from customer file, fallback to contact file if not available",
    "Calculate total by summing all line item amounts for this order",
    "Use primary phone if available, otherwise use mobile. Standardize to 10-digit format",
    "Convert date from MM/DD/YYYY format to ISO 8601 format",
  ];

  const handleSave = () => {
    onRuleChange(rule);
    onSave();
  };

  return (
    <SpaceBetween size="l">
      <Container
        header={
          <Header
            variant="h3"
            description={`Define transformation logic for ${targetColumnName}`}
            actions={
              <Button
                variant="link"
                onClick={() => setShowExamples(!showExamples)}
              >
                {showExamples ? "Hide" : "Show"} Examples
              </Button>
            }
          >
            Natural Language Rule Editor
          </Header>
        }
      >
        <SpaceBetween direction="vertical" size="l">
          {showExamples && (
            <Alert type="info" header="Example Rules">
              <SpaceBetween direction="vertical" size="xs">
                {exampleRules.map((example, index) => (
                  <Box key={index} variant="span" fontSize="body-s">
                    • {example}
                  </Box>
                ))}
              </SpaceBetween>
            </Alert>
          )}

          <FormField
            label="Natural Language Rule"
            description="Describe in plain English how this target column should be populated from the source data"
          >
            <Textarea
              value={rule}
              onChange={({ detail }) => setRule(detail.value)}
              placeholder="e.g., Combine first name and last name from customer file, capitalize each word"
              rows={4}
            />
          </FormField>

          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="link">Cancel</Button>
              <Button
                variant="primary"
                onClick={handleSave}
                disabled={!rule.trim()}
              >
                Save Rule
              </Button>
            </SpaceBetween>
          </Box>
        </SpaceBetween>
      </Container>
    </SpaceBetween>
  );
};

export default NaturalLanguageRuleEditor;
