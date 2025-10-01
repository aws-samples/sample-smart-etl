import {
  Alert,
  Badge,
  Box,
  Button,
  Checkbox,
  ColumnLayout,
  Container,
  FileUpload,
  Form,
  FormField,
  Header,
  Input,
  Modal,
  Select,
  SpaceBetween,
  Table,
  Textarea,
} from "@cloudscape-design/components";
import React, { useCallback, useMemo, useState } from "react";
import { ColumnType } from "../../../types/schema";
import {
  createTableFromCSVWithoutPK,
  ensureTableHasPrimaryKey,
  parseCSVContent,
  ParsedCSVData,
  TableImportResult,
} from "../utils/schemaImporter";

interface ImportTableFromCSVModalProps {
  visible: boolean;
  onDismiss: () => void;
  onImport: (table: any) => void;
  existingTableNames: string[];
}

interface ImportState {
  tableName: string;
  csvContent: string;
  files: File[];
  parsedData: ParsedCSVData | null;
  columnConfigs: ColumnConfig[];
  loading: boolean;
  result: TableImportResult | null;
  step: "upload" | "configure" | "preview";
}

interface ColumnConfig {
  originalName: string;
  name: string;
  type: ColumnType;
  nullable: boolean;
  primaryKey: boolean;
  confidence: number;
  samples: string[];
}

const COLUMN_TYPE_OPTIONS = [
  { value: "string", label: "String (Text)" },
  { value: "integer", label: "Integer (Whole numbers)" },
  { value: "float", label: "Float (Decimal numbers)" },
  { value: "boolean", label: "Boolean (True/False)" },
  { value: "date", label: "Date (YYYY-MM-DD)" },
  { value: "datetime", label: "DateTime (YYYY-MM-DD HH:MM:SS)" },
  { value: "text", label: "Text (Long text)" },
];

const ImportTableFromCSVModal: React.FC<ImportTableFromCSVModalProps> = ({
  visible,
  onDismiss,
  onImport,
  existingTableNames,
}) => {
  const [importState, setImportState] = useState<ImportState>({
    tableName: "",
    csvContent: "",
    files: [],
    parsedData: null,
    columnConfigs: [],
    loading: false,
    result: null,
    step: "upload",
  });

  const handleFileUpload = useCallback((files: File[]) => {
    setImportState((prev) => ({ ...prev, files, result: null }));

    if (files.length > 0) {
      const file = files[0];
      const reader = new FileReader();

      reader.onload = (e) => {
        const content = e.target?.result as string;
        setImportState((prev) => ({
          ...prev,
          csvContent: content,
          tableName: prev.tableName || file.name.replace(/\.csv$/i, ""),
        }));
      };

      reader.readAsText(file);
    }
  }, []);

  const handleParseCSV = useCallback(() => {
    if (!importState.csvContent.trim()) {
      setImportState((prev) => ({
        ...prev,
        result: {
          success: false,
          errors: ["Please provide CSV content or upload a file"],
          warnings: [],
        },
      }));
      return;
    }

    setImportState((prev) => ({ ...prev, loading: true, result: null }));

    try {
      const parsedData = parseCSVContent(importState.csvContent);

      // Convert to column configs for editing
      const columnConfigs: ColumnConfig[] = parsedData.columnTypes.map(
        (col) => ({
          originalName: col.columnName,
          name: col.columnName,
          type: col.inferredType,
          nullable: col.nullable,
          primaryKey: col.suggestedAsPrimaryKey,
          confidence: col.confidence,
          samples: col.samples,
        })
      );

      setImportState((prev) => ({
        ...prev,
        loading: false,
        parsedData,
        columnConfigs,
        step: "configure",
      }));
    } catch (error) {
      setImportState((prev) => ({
        ...prev,
        loading: false,
        result: {
          success: false,
          errors: [`CSV parsing error: ${error}`],
          warnings: [],
        },
      }));
    }
  }, [importState.csvContent]);

  const handleImportTable = useCallback(() => {
    if (!importState.tableName.trim()) {
      setImportState((prev) => ({
        ...prev,
        result: {
          success: false,
          errors: ["Table name is required"],
          warnings: [],
        },
      }));
      return;
    }

    if (existingTableNames.includes(importState.tableName.trim())) {
      setImportState((prev) => ({
        ...prev,
        result: {
          success: false,
          errors: ["Table name already exists in this schema"],
          warnings: [],
        },
      }));
      return;
    }

    setImportState((prev) => ({ ...prev, loading: true, result: null }));

    try {
      if (!importState.parsedData) {
        throw new Error("No parsed CSV data available");
      }

      // 1. Create table WITHOUT auto primary key enforcement
      let table = createTableFromCSVWithoutPK(
        importState.parsedData,
        importState.tableName.trim()
      );

      // 2. Apply user configurations to columns
      table.columns = table.columns.map((column) => {
        const config = importState.columnConfigs.find(
          (c) => c.originalName === column.name
        );
        if (config) {
          return {
            ...column,
            name: config.name,
            type: config.type,
            nullable: config.nullable,
            mandatory: !config.nullable,
            constraints: {
              ...column.constraints,
              primary_key: config.primaryKey,
              foreign_key: false,
              unique: config.primaryKey,
            },
          };
        }
        return column;
      });

      // 3. NOW check if we need to add auto primary key after user configs applied
      const primaryKeyColumns = importState.columnConfigs.filter(
        (col) => col.primaryKey
      );
      const warnings: string[] = [];
      if (primaryKeyColumns.length === 0) {
        warnings.push(
          'No primary key selected - an auto-incrementing "id" column was automatically added'
        );
        table = ensureTableHasPrimaryKey(table);
      }

      // 4. Success - import the table
      const result: TableImportResult = {
        success: true,
        table,
        errors: [],
        warnings,
      };

      setImportState((prev) => ({
        ...prev,
        loading: false,
        result,
      }));

      onImport(table);
      handleDismiss();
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
    importState.tableName,
    importState.parsedData,
    importState.columnConfigs,
    existingTableNames,
    onImport,
  ]);

  const handleDismiss = useCallback(() => {
    setImportState({
      tableName: "",
      csvContent: "",
      files: [],
      parsedData: null,
      columnConfigs: [],
      loading: false,
      result: null,
      step: "upload",
    });
    onDismiss();
  }, [onDismiss]);

  const updateColumnConfig = useCallback(
    (index: number, updates: Partial<ColumnConfig>) => {
      setImportState((prev) => ({
        ...prev,
        columnConfigs: prev.columnConfigs.map((config, i) =>
          i === index ? { ...config, ...updates } : config
        ),
      }));
    },
    []
  );

  const handleBackToUpload = useCallback(() => {
    setImportState((prev) => ({ ...prev, step: "upload", result: null }));
  }, []);

  const previewData = useMemo(() => {
    if (!importState.parsedData) return [];
    return importState.parsedData.rows.slice(0, 5); // Show first 5 rows
  }, [importState.parsedData]);

  const renderUploadStep = () => (
    <SpaceBetween direction="vertical" size="l">
      <FormField
        label="Table Name"
        constraintText="Enter a name for the table to be created"
      >
        <Input
          value={importState.tableName}
          onChange={({ detail }) =>
            setImportState((prev) => ({ ...prev, tableName: detail.value }))
          }
          placeholder="e.g., customers, products, orders"
        />
      </FormField>

      <FormField
        label="Upload CSV File"
        constraintText="Upload a CSV file or paste content below"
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
          accept=".csv"
          constraintText="Only CSV files are accepted."
        />
      </FormField>

      <FormField
        label="CSV Content"
        constraintText="Paste your CSV content here or upload a file above"
      >
        <Textarea
          value={importState.csvContent}
          onChange={({ detail }) =>
            setImportState((prev) => ({
              ...prev,
              csvContent: detail.value,
              result: null,
            }))
          }
          placeholder="customer_id,name,email,phone&#10;1,John Smith,john@email.com,555-0101&#10;2,Jane Doe,jane@email.com,555-0102"
          rows={8}
        />
      </FormField>

      <Box variant="h4">Expected CSV Format</Box>
      <Box color="text-body-secondary">
        <ul>
          <li>First row should contain column headers</li>
          <li>Comma-separated values</li>
          <li>Use quotes around values containing commas</li>
          <li>Empty values are allowed and will be marked as nullable</li>
        </ul>
      </Box>
    </SpaceBetween>
  );

  const renderConfigureStep = () => (
    <SpaceBetween direction="vertical" size="l">
      <Alert type="success">
        Successfully parsed CSV! Found {importState.parsedData?.headers.length}{" "}
        columns and {importState.parsedData?.rows.length} data rows.
      </Alert>

      <Header variant="h3">Column Configuration</Header>

      {importState.columnConfigs.map((config, index) => (
        <Container
          key={index}
          header={
            <Header variant="h3">
              {config.originalName}
              {config.confidence < 1 && (
                <Badge color="severity-medium">
                  {Math.round(config.confidence * 100)}% confidence
                </Badge>
              )}
            </Header>
          }
        >
          <ColumnLayout columns={4}>
            <FormField label="Column Name">
              <Input
                value={config.name}
                onChange={({ detail }) =>
                  updateColumnConfig(index, { name: detail.value })
                }
              />
            </FormField>

            <FormField label="Data Type">
              <Select
                selectedOption={{
                  value: config.type,
                  label:
                    COLUMN_TYPE_OPTIONS.find((opt) => opt.value === config.type)
                      ?.label || config.type,
                }}
                onChange={({ detail }) =>
                  updateColumnConfig(index, {
                    type: detail.selectedOption.value as ColumnType,
                  })
                }
                options={COLUMN_TYPE_OPTIONS}
              />
            </FormField>

            <FormField label="Constraints">
              <SpaceBetween direction="vertical" size="s">
                <Checkbox
                  checked={config.nullable}
                  onChange={({ detail }) =>
                    updateColumnConfig(index, { nullable: detail.checked })
                  }
                >
                  Nullable
                </Checkbox>
                <Checkbox
                  checked={config.primaryKey}
                  onChange={({ detail }) =>
                    updateColumnConfig(index, { primaryKey: detail.checked })
                  }
                >
                  Primary Key
                </Checkbox>
              </SpaceBetween>
            </FormField>

            <FormField label="Sample Values">
              <Box>
                {config.samples.slice(0, 3).map((sample, i) => (
                  <Box key={i} variant="code" fontSize="body-s">
                    {sample || "<empty>"}
                  </Box>
                ))}
              </Box>
            </FormField>
          </ColumnLayout>
        </Container>
      ))}

      <Alert type="info">
        If no primary key is selected, an auto-incrementing "id" column will be
        automatically added. Primary Key columns will automatically be set as
        unique and non-nullable.
      </Alert>
    </SpaceBetween>
  );

  const renderPreviewStep = () => (
    <SpaceBetween direction="vertical" size="l">
      <Header variant="h3">Data Preview</Header>

      <Table
        columnDefinitions={importState.columnConfigs.map((config) => ({
          id: config.name,
          header: config.name,
          cell: (item: string[]) => {
            const index = importState.columnConfigs.findIndex(
              (c) => c.name === config.name
            );
            return item[index] || "<empty>";
          },
        }))}
        items={previewData}
        empty={
          <Box textAlign="center" color="inherit">
            <b>No data</b>
            <Box color="inherit">No data to display</Box>
          </Box>
        }
      />

      <Box variant="small" color="text-body-secondary">
        Showing first 5 rows of {importState.parsedData?.rows.length} total rows
      </Box>
    </SpaceBetween>
  );

  const getFooterButtons = () => {
    switch (importState.step) {
      case "upload":
        return (
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={handleDismiss}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={handleParseCSV}
              loading={importState.loading}
              disabled={!importState.csvContent || importState.loading}
            >
              {importState.loading ? "Parsing..." : "Parse CSV"}
            </Button>
          </SpaceBetween>
        );

      case "configure":
        return (
          <SpaceBetween direction="horizontal" size="xs">
            <Button variant="link" onClick={handleBackToUpload}>
              Back
            </Button>
            <Button
              onClick={() =>
                setImportState((prev) => ({ ...prev, step: "preview" }))
              }
            >
              Preview Data
            </Button>
            <Button
              variant="primary"
              onClick={handleImportTable}
              loading={importState.loading}
              disabled={!importState.tableName.trim() || importState.loading}
            >
              {importState.loading ? "Importing..." : "Import Table"}
            </Button>
          </SpaceBetween>
        );

      case "preview":
        return (
          <SpaceBetween direction="horizontal" size="xs">
            <Button
              onClick={() =>
                setImportState((prev) => ({ ...prev, step: "configure" }))
              }
            >
              Back to Configure
            </Button>
            <Button
              variant="primary"
              onClick={handleImportTable}
              loading={importState.loading}
              disabled={!importState.tableName.trim() || importState.loading}
            >
              {importState.loading ? "Importing..." : "Import Table"}
            </Button>
          </SpaceBetween>
        );
    }
  };

  return (
    <Modal
      onDismiss={handleDismiss}
      visible={visible}
      closeAriaLabel="Close import modal"
      size="large"
      footer={<Box float="right">{getFooterButtons()}</Box>}
      header="Import Table from CSV"
    >
      <Form>
        <SpaceBetween direction="vertical" size="l">
          {importState.step === "upload" && renderUploadStep()}
          {importState.step === "configure" && renderConfigureStep()}
          {importState.step === "preview" && renderPreviewStep()}

          {/* Error/Success Results */}
          {importState.result && (
            <Container>
              <SpaceBetween direction="vertical" size="s">
                {importState.result.success ? (
                  <Alert type="success">Table imported successfully!</Alert>
                ) : (
                  <Alert type="error">
                    Import failed. Please check the errors below.
                  </Alert>
                )}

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
              </SpaceBetween>
            </Container>
          )}
        </SpaceBetween>
      </Form>
    </Modal>
  );
};

export default ImportTableFromCSVModal;
