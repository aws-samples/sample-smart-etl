import {
  Alert,
  Box,
  Button,
  Container,
  FileUpload,
  Form,
  FormField,
  Header,
  Input,
  Modal,
  ProgressBar,
  SpaceBetween,
  Tabs,
  Textarea,
} from "@cloudscape-design/components";
import React, { useCallback, useState } from "react";
import { Schema } from "../../../types/schema";
import {
  importFromSQL,
  importFromYAML,
  ImportResult,
} from "../utils/schemaImporter";

interface ImportSchemaModalProps {
  visible: boolean;
  onDismiss: () => void;
  onImport: (schema: Schema) => void;
}

interface ImportState {
  importType: "yaml" | "sql";
  schemaName: string;
  content: string;
  files: File[];
  loading: boolean;
  result: ImportResult | null;
}

const ImportSchemaModal: React.FC<ImportSchemaModalProps> = ({
  visible,
  onDismiss,
  onImport,
}) => {
  const [importState, setImportState] = useState<ImportState>({
    importType: "yaml",
    schemaName: "",
    content: "",
    files: [],
    loading: false,
    result: null,
  });

  const handleImportTypeChange = useCallback((type: "yaml" | "sql") => {
    setImportState((prev) => ({
      ...prev,
      importType: type,
      content: "",
      files: [],
      result: null,
    }));
  }, []);

  const handleFileUpload = useCallback((files: File[]) => {
    setImportState((prev) => ({ ...prev, files, result: null }));

    if (files.length > 0) {
      const file = files[0];
      const reader = new FileReader();

      reader.onload = (e) => {
        let content = e.target?.result as string;

        // Check if content is base64 encoded and decode if necessary
        try {
          if (content.match(/^[A-Za-z0-9+/]+=*$/)) {
            content = atob(content);
          }
        } catch (error) {
          // Not base64, use as is
        }

        setImportState((prev) => ({
          ...prev,
          content,
          schemaName:
            prev.schemaName || file.name.replace(/\.(yaml|yml|sql)$/i, ""),
        }));
      };

      reader.readAsText(file);
    }
  }, []);

  const handleImport = useCallback(async () => {
    if (!importState.content) {
      setImportState((prev) => ({
        ...prev,
        result: {
          success: false,
          errors: ["Please provide schema content or upload a file"],
          warnings: [],
        },
      }));
      return;
    }

    setImportState((prev) => ({ ...prev, loading: true, result: null }));

    try {
      let result: ImportResult;

      if (importState.importType === "yaml") {
        result = importFromYAML(importState.content);
      } else {
        if (!importState.schemaName.trim()) {
          setImportState((prev) => ({
            ...prev,
            loading: false,
            result: {
              success: false,
              errors: ["Schema name is required for SQL imports"],
              warnings: [],
            },
          }));
          return;
        }
        result = importFromSQL(
          importState.content,
          importState.schemaName.trim()
        );
      }

      setImportState((prev) => ({ ...prev, loading: false, result }));

      if (result.success && result.schema) {
        // Auto-proceed if successful with no errors
        if (result.errors.length === 0) {
          onImport(result.schema);
          handleDismiss();
        }
      }
    } catch (error) {
      setImportState((prev) => ({
        ...prev,
        loading: false,
        result: {
          success: false,
          errors: [`Import failed: ${error}`],
          warnings: [],
        },
      }));
    }
  }, [
    importState.content,
    importState.importType,
    importState.schemaName,
    onImport,
  ]);

  const handleProceed = useCallback(() => {
    if (importState.result?.success && importState.result.schema) {
      onImport(importState.result.schema);
      handleDismiss();
    }
  }, [importState.result, onImport]);

  const handleDismiss = useCallback(() => {
    setImportState({
      importType: "yaml",
      schemaName: "",
      content: "",
      files: [],
      loading: false,
      result: null,
    });
    onDismiss();
  }, [onDismiss]);

  return (
    <Modal
      onDismiss={handleDismiss}
      visible={visible}
      closeAriaLabel="Close import modal"
      size="large"
      footer={
        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={handleDismiss}>
              Cancel
            </Button>
            {importState.result?.success && importState.result.schema ? (
              <Button variant="primary" onClick={handleProceed}>
                Import Schema ({importState.result.schema.tables.length} tables)
              </Button>
            ) : (
              <Button
                variant="primary"
                onClick={handleImport}
                loading={importState.loading}
                disabled={!importState.content || importState.loading}
              >
                {importState.loading ? "Processing..." : "Import"}
              </Button>
            )}
          </SpaceBetween>
        </Box>
      }
      header="Import Schema"
    >
      <Form>
        <SpaceBetween direction="vertical" size="l">
          {/* Import Type Selection */}
          <FormField
            label="Import Type"
            constraintText="Choose the format of your schema file"
          >
            <Tabs
              tabs={[
                {
                  label: "YAML Schema",
                  id: "yaml",
                  content: (
                    <Container>
                      <SpaceBetween direction="vertical" size="s">
                        <Box variant="p">
                          Import a previously exported schema in YAML format.
                          This preserves all schema metadata, relationships, and
                          processing order.
                        </Box>
                        <Alert type="info">
                          YAML import supports complete schema recreation with
                          all relationships and constraints.
                        </Alert>
                      </SpaceBetween>
                    </Container>
                  ),
                },
                {
                  label: "SQL Database",
                  id: "sql",
                  content: (
                    <Container>
                      <SpaceBetween direction="vertical" size="s">
                        <Box variant="p">
                          Import from SQL CREATE TABLE statements (MySQL
                          format). The importer will parse table definitions,
                          columns, constraints, and foreign key relationships.
                        </Box>
                        <Alert type="warning">
                          SQL import supports MySQL format. Some advanced
                          features may need manual adjustment.
                        </Alert>
                      </SpaceBetween>
                    </Container>
                  ),
                },
              ]}
              activeTabId={importState.importType}
              onChange={(event) =>
                handleImportTypeChange(
                  event.detail.activeTabId as "yaml" | "sql"
                )
              }
            />
          </FormField>

          {/* Schema Name (for SQL imports) */}
          {importState.importType === "sql" && (
            <FormField
              label="Schema Name"
              constraintText="Required for SQL imports"
            >
              <Input
                value={importState.schemaName}
                onChange={({ detail }) =>
                  setImportState((prev) => ({
                    ...prev,
                    schemaName: detail.value,
                  }))
                }
                placeholder="Enter a name for your imported schema"
              />
            </FormField>
          )}

          {/* File Upload */}
          <FormField
            label="Upload File"
            constraintText={`Upload a ${importState.importType.toUpperCase()} file or paste content below`}
          >
            <FileUpload
              onChange={({ detail }) => handleFileUpload(detail.value)}
              value={importState.files}
              i18nStrings={{
                uploadButtonText: (e) => (e ? "Choose files" : "Choose file"),
                dropzoneText: (e) =>
                  e ? "Drop files to upload" : "Drop file to upload",
                removeFileAriaLabel: (e) => `Remove file ${e + 1}`,
                limitShowFewer: "Show fewer files",
                limitShowMore: "Show more files",
                errorIconAriaLabel: "Error",
              }}
              showFileLastModified
              showFileSize
              showFileThumbnail
              accept={importState.importType === "yaml" ? ".yaml,.yml" : ".sql"}
              constraintText={`Only ${importState.importType.toUpperCase()} files are accepted.`}
            />
          </FormField>

          {/* Content Input */}
          <FormField
            label={`${importState.importType.toUpperCase()} Content`}
            constraintText="Paste your schema content here or upload a file above"
          >
            <Textarea
              value={importState.content}
              onChange={({ detail }) =>
                setImportState((prev) => ({
                  ...prev,
                  content: detail.value,
                  result: null,
                }))
              }
              placeholder={
                importState.importType === "yaml"
                  ? 'Paste your YAML schema content here...\n\nExample:\nname: "My Schema"\ndescription: "Description"\ntables:\n  - name: "users"\n    columns:\n      - name: "id"\n        type: "integer"'
                  : "Paste your SQL CREATE TABLE statements here...\n\nExample:\nCREATE TABLE users (\n  id INT PRIMARY KEY,\n  name VARCHAR(100) NOT NULL,\n  email VARCHAR(255) UNIQUE\n) ENGINE=InnoDB;"
              }
              rows={12}
            />
          </FormField>

          {/* Loading Progress */}
          {importState.loading && (
            <Box>
              <ProgressBar
                status="in-progress"
                value={50}
                label="Processing schema import..."
                description="Parsing and validating schema structure..."
              />
            </Box>
          )}

          {/* Import Results */}
          {importState.result && (
            <Container>
              <SpaceBetween direction="vertical" size="s">
                {importState.result.success ? (
                  <Alert type="success">
                    <Box>
                      <strong>Import successful!</strong>
                      <br />
                      Found {importState.result.schema?.tables.length} tables
                      with{" "}
                      {importState.result.schema?.tables.reduce(
                        (acc, table) =>
                          acc + (table.relationships?.length || 0),
                        0
                      )}{" "}
                      relationships.
                    </Box>
                  </Alert>
                ) : (
                  <Alert type="error">
                    <Box>
                      <strong>Import failed</strong>
                      <br />
                      Please check the errors below and fix your schema content.
                    </Box>
                  </Alert>
                )}

                {/* Errors */}
                {importState.result.errors.length > 0 && (
                  <Container header={<Header>Errors</Header>}>
                    <SpaceBetween direction="vertical" size="xs">
                      {importState.result.errors.map((error, index) => (
                        <Box key={index} color="text-status-error">
                          • {error}
                        </Box>
                      ))}
                    </SpaceBetween>
                  </Container>
                )}

                {/* Warnings */}
                {importState.result.warnings.length > 0 && (
                  <Container header={<Header>Warnings</Header>}>
                    <SpaceBetween direction="vertical" size="xs">
                      {importState.result.warnings.map((warning, index) => (
                        <Box key={index} color="text-status-warning">
                          • {warning}
                        </Box>
                      ))}
                    </SpaceBetween>
                  </Container>
                )}

                {/* Success Details */}
                {importState.result.success && importState.result.schema && (
                  <Container header={<Header>Schema Preview</Header>}>
                    <SpaceBetween direction="vertical" size="s">
                      <Box>
                        <strong>Name:</strong> {importState.result.schema.name}
                      </Box>
                      <Box>
                        <strong>Description:</strong>{" "}
                        {importState.result.schema.description}
                      </Box>
                      <Box>
                        <strong>Tables:</strong>{" "}
                        {importState.result.schema.tables.length}
                      </Box>
                      <Box>
                        <strong>Total Columns:</strong>{" "}
                        {importState.result.schema.tables.reduce(
                          (acc, table) => acc + table.columns.length,
                          0
                        )}
                      </Box>
                      <Box>
                        <strong>Total Relationships:</strong>{" "}
                        {importState.result.schema.tables.reduce(
                          (acc, table) =>
                            acc + (table.relationships?.length || 0),
                          0
                        )}
                      </Box>
                    </SpaceBetween>
                  </Container>
                )}
              </SpaceBetween>
            </Container>
          )}
        </SpaceBetween>
      </Form>
    </Modal>
  );
};

export default ImportSchemaModal;
