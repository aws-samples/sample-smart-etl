import {
  Alert,
  Badge,
  Box,
  Button,
  ColumnLayout,
  Container,
  ExpandableSection,
  FormField,
  Header,
  Input,
  Modal,
  ProgressBar,
  Select,
  SpaceBetween,
  Spinner,
  StatusIndicator,
  Table,
  Tabs,
  Textarea,
} from "@cloudscape-design/components";
import { get } from "aws-amplify/api";
import React, { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import apiService from "../../services/api";
import { mappingsService } from "../../services/mappingsService";
import { migrationService } from "../../services/migrationService";
import { sourceDataService } from "../../services/sourceDataService";
import { Schema } from "../../types/schema";
import { API_NAME, getJwtToken } from "../Auth";
import { useAnalysis } from "../SourceManagement/contexts/AnalysisContext";

interface MappingGenerationProps {
  onValidationScoreChange?: (score: number) => void;
}

const MappingGeneration: React.FC<MappingGenerationProps> = ({
  onValidationScoreChange,
}) => {
  const { state } = useAnalysis();
  const { migrationId } = useParams<{ migrationId: string }>();

  // Predefined transformation options
  const transformationOptions = [
    { label: "UPPER - Convert to uppercase", value: "UPPER" },
    { label: "LOWER - Convert to lowercase", value: "LOWER" },
    { label: "TRIM - Remove leading/trailing spaces", value: "TRIM" },
    { label: "CONCAT - Concatenate fields", value: "CONCAT" },
    { label: "SUBSTRING - Extract substring", value: "SUBSTRING" },
    { label: "REPLACE - Replace text", value: "REPLACE" },
    { label: "COALESCE - Use first non-null value", value: "COALESCE" },
    { label: "CAST_INT - Convert to integer", value: "CAST_INT" },
    { label: "CAST_FLOAT - Convert to decimal", value: "CAST_FLOAT" },
    { label: "CAST_STRING - Convert to text", value: "CAST_STRING" },
  ];

  // State for mapping generation
  const [selectedTable, setSelectedTable] = useState<string>("");
  const [selectedSchema, setSelectedSchema] = useState<string>("");
  const [targetSchema, setTargetSchema] = useState<Schema | null>(null);
  const [migration, setMigration] = useState<any>(null);
  const [sourceAnalysis, setSourceAnalysis] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [validating, setValidating] = useState(false);
  const [mappings, setMappings] = useState<any[]>([]);
  const [allGeneratedMappings, setAllGeneratedMappings] = useState<any>({});
  const [activeTabId, setActiveTabId] = useState("mapping");

  const [validationResults, setValidationResults] = useState<any[]>([]);
  const [allValidationResults, setAllValidationResults] = useState<{
    [key: string]: any[];
  }>({});
  const [validationScore, setValidationScore] = useState(0);
  const [iterationCount, setIterationCount] = useState(0);

  // Source data structure for mapping
  const [sourceColumns, setSourceColumns] = useState<any[]>([]);
  const [sourceTables, setSourceTables] = useState<any[]>([]);

  // Reference insertion modal state
  const [showReferenceModal, setShowReferenceModal] = useState(false);
  const [currentMappingIndex, setCurrentMappingIndex] = useState<number>(-1);
  const [selectedRefTable, setSelectedRefTable] = useState<string>("");
  const [selectedRefColumn, setSelectedRefColumn] = useState<string>("");
  const [scratchpadCode, setScratchpadCode] = useState<string>("");
  const [naturalLanguageContext, setNaturalLanguageContext] =
    useState<string>("");
  const [globalContextTabId, setGlobalContextTabId] = useState("python");
  const [showScratchpadReferenceModal, setShowScratchpadReferenceModal] =
    useState(false);
  const [scratchpadRefTable, setScratchpadRefTable] = useState<string>("");
  const [scratchpadRefColumn, setScratchpadRefColumn] = useState<string>("");
  const [showSaveAlert, setShowSaveAlert] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [saving, setSaving] = useState(false);

  // Get target table options for dropdown
  const tableOptions =
    targetSchema?.tables?.map((table) => ({
      label: table.name,
      value: table.table_id,
    })) || [];

  useEffect(() => {
    if (!migrationId) return;

    const loadMigrationData = async () => {
      try {
        setLoading(true);

        // 1. Get migration details
        const migrationData = await migrationService.getMigration(migrationId);
        setMigration(migrationData);

        // 2. Get target schema using the schema_id from migration
        const schemaData = await apiService.getSchema(migrationData.schema_id);
        setTargetSchema(schemaData);

        // 3. Get source files for this migration
        //const sourceFiles = await sourceDataService.getMigrationFiles(
        //  migrationId
        //);

        // 4. Load the existing YAML schema to get correct table and column IDs
        try {
          const schemaData = await sourceDataService.getSchema(migrationId);

          if (schemaData.analysis?.tables) {
            const allSourceTables: any[] = [];
            const allSourceColumns: any[] = [];

            schemaData.analysis.tables.forEach((table: any) => {
              // Create source table entry
              const sourceTable = {
                table_id: table.table_id,
                table_name: table.name,
                columns: table.columns || [],
              };
              allSourceTables.push(sourceTable);

              // Add columns using actual column_id from schema
              if (table.columns) {
                const tableColumns = table.columns.map((col: any) => ({
                  column_id: col.column_id,
                  column_name: col.name,
                  data_type: col.type || "string",
                  table_id: table.table_id,
                  table_name: table.name,
                  sample_values: [],
                }));
                allSourceColumns.push(...tableColumns);
              }
            });

            setSourceTables(allSourceTables);
            setSourceColumns(allSourceColumns);
            setSourceAnalysis({ tables: allSourceTables });

            // 5. Try to load existing mappings after source data is loaded
            const existingMappings = await loadExistingMappings(
              migrationId,
              allSourceColumns,
              allSourceTables
            );

            if (!existingMappings) {
              console.log("No existing mappings found, starting auto-workflow");
              // Auto-generate, validate, and save mappings if none exist
              setTimeout(async () => {
                try {
                  console.log("Starting auto-generation...");
                  await handleGenerateMappings();

                  setTimeout(async () => {
                    try {
                      console.log("Starting auto-validation...");
                      await handleValidateMappings();

                      setTimeout(async () => {
                        try {
                          console.log("Starting auto-save...");
                          await saveMappings();
                        } catch (saveError) {
                          console.error("Auto-save failed:", saveError);
                        }
                      }, 1000);
                    } catch (validationError) {
                      console.error("Auto-validation failed:", validationError);
                    }
                  }, 1500);
                } catch (generationError) {
                  console.error("Auto-generation failed:", generationError);
                }
              }, 500);
            } else {
              console.log("Existing mappings loaded successfully");
            }
          }
        } catch (error) {
          console.error("Failed to load schema:", error);
        }
      } catch (error) {
        console.error("Failed to load migration data:", error);
      } finally {
        setLoading(false);
      }
    };

    loadMigrationData();
  }, [migrationId]);

  useEffect(() => {
    if (selectedSchema) {
    }
  }, [selectedSchema]);

  // Auto-select first table when mappings are loaded
  useEffect(() => {
    if (
      Object.keys(allGeneratedMappings).length > 0 &&
      !selectedTable &&
      targetSchema?.tables?.[0]
    ) {
      const firstTableId = targetSchema.tables[0].table_id;
      const firstTableName = targetSchema.tables[0].name;
      setSelectedTable(firstTableId);
      setActiveTabId("mapping");
      if (allGeneratedMappings[firstTableName]) {
        setMappings(allGeneratedMappings[firstTableName].field_mappings || []);
        // Run validation after mappings are set and source data is available
        if (sourceColumns.length > 0 && sourceTables.length > 0) {
          setTimeout(() => handleValidateMappings(), 200);
        }
      }
    }
  }, [allGeneratedMappings, selectedTable, targetSchema]);

  // Load validation results for selected table when they become available
  useEffect(() => {
    if (
      selectedTable &&
      targetSchema &&
      Object.keys(allValidationResults).length > 0
    ) {
      const tableName = targetSchema.tables?.find(
        (t) => t.table_id === selectedTable
      )?.name;
      if (tableName && allValidationResults[tableName]) {
        setValidationResults(allValidationResults[tableName]);
      }
    }
  }, [allValidationResults, selectedTable, targetSchema]);

  const handleGenerateMappings = async () => {
    if (!targetSchema || !migration || generating) return;

    setGenerating(true);

    try {
      // Start async mapping generation
      const { job_id } = await mappingsService.startMappingGeneration(
        migration.id
      );

      // Poll for completion every 5 seconds
      const pollInterval = setInterval(async () => {
        try {
          const status = await mappingsService.getMappingGenerationStatus(
            job_id
          );

          if (status.status === "COMPLETED") {
            clearInterval(pollInterval);
            // Load the generated mappings
            const existingMappings = await loadExistingMappings(
              migration.id,
              sourceColumns,
              sourceTables
            );
            if (existingMappings) {
              console.log("Mappings generated and loaded successfully!");
            }
            setGenerating(false);
          } else if (status.status === "FAILED") {
            clearInterval(pollInterval);
            console.error("Mapping generation failed:", status.error);
            alert(`Failed to generate mappings: ${status.error}`);
            setGenerating(false);
          }
        } catch (pollError) {
          console.error("Failed to check job status:", pollError);
        }
      }, 5000);

      // Set timeout to stop polling after 10 minutes
      setTimeout(() => {
        clearInterval(pollInterval);
        if (generating) {
          setGenerating(false);
          alert("Mapping generation timed out. Please try again.");
        }
      }, 600000);
    } catch (error) {
      console.error("Failed to start mapping generation:", error);
      alert("Failed to start mapping generation. Please try again.");
      setGenerating(false);
    }
  };

  const handleUpdateMapping = (index: number, field: string, value: any) => {
    const updatedMappings = [...mappings];
    updatedMappings[index] = { ...updatedMappings[index], [field]: value };

    // If updating source_table_id, clear related fields
    if (field === "source_table_id") {
      updatedMappings[index].source_column_id = "";
      updatedMappings[index].source_field = "";
    }

    setMappings(updatedMappings);
    setHasUnsavedChanges(true);
    console.log("Updated mapping:", updatedMappings[index]);
  };

  const handleValidateMappings = async () => {
    setValidating(true);

    // Simulate API call
    await new Promise((resolve) => setTimeout(resolve, 2000));

    // Validate mappings for all tables
    const allResults: { [key: string]: any[] } = {};
    let totalValid = 0;
    let totalMappings = 0;

    // Use current mappings for selected table, allGeneratedMappings for others
    const currentTableName =
      selectedTable && targetSchema
        ? targetSchema.tables?.find((t) => t.table_id === selectedTable)?.name
        : null;

    Object.keys(allGeneratedMappings).forEach((tableName) => {
      const fieldMappings =
        tableName === currentTableName
          ? mappings
          : allGeneratedMappings[tableName].field_mappings || [];

      const tableResults = fieldMappings.map((mapping: any) => {
        const isValid =
          mapping.mapping_type === "constant"
            ? mapping.transformation_rule !== ""
            : mapping.mapping_type === "natural_language"
            ? mapping.transformation_rule !== ""
            : mapping.mapping_type === "table_function"
            ? mapping.source_table_id !== "" &&
              mapping.transformation_rule !== ""
            : mapping.mapping_type === "ignore"
            ? true
            : mapping.source_table_id !== "" && mapping.source_column_id !== "";
        const issues = isValid
          ? []
          : mapping.mapping_type === "constant"
          ? ["Constant value is required"]
          : mapping.mapping_type === "natural_language"
          ? ["Natural language description is required"]
          : mapping.mapping_type === "table_function"
          ? mapping.source_table_id === ""
            ? ["Source table is required"]
            : ["Python code is required"]
          : mapping.mapping_type === "ignore"
          ? []
          : ["Source field is required"];

        if (isValid) totalValid++;
        totalMappings++;

        return {
          target_field: mapping.target_field,
          is_valid: isValid,
          issues,
        };
      });

      allResults[tableName] = tableResults;
    });

    // Calculate overall validation score
    const score = totalMappings > 0 ? (totalValid / totalMappings) * 100 : 0;

    setAllValidationResults(allResults);

    // Set current table results if a table is selected
    if (selectedTable && targetSchema) {
      const tableName = targetSchema.tables?.find(
        (t) => t.table_id === selectedTable
      )?.name;
      if (tableName && allResults[tableName]) {
        setValidationResults(allResults[tableName]);
      }
    }

    setValidationScore(score);
    setIterationCount(iterationCount + 1);
    setValidating(false);

    // Notify parent component of validation score change
    if (onValidationScoreChange) {
      onValidationScoreChange(score);
    }
  };

  const getValidationScoreColor = (score: number) => {
    if (score >= 90) return "green" as const;
    if (score >= 70) return "blue" as const;
    return "red" as const;
  };

  // Get source column options for dropdown, filtered by table
  const getSourceColumnOptions = (tableId?: string) => {
    if (!tableId) return [];

    const filteredColumns = sourceColumns.filter(
      (col) => col.table_id === tableId
    );
    console.log("Filtered columns for table", tableId, ":", filteredColumns);

    return filteredColumns.map((column) => ({
      label: `${column.column_name} (${column.data_type})`, // [ID: ${column.column_id}]`,
      value: column.column_id,
    }));
  };

  const getDescriptiveDescription = (mapping: any) => {
    if (mapping.mapping_type === "format_date") {
      const [currentFormat, requiredFormat] = (
        mapping.transformation_rule || "|"
      ).split("|");
      return `Transform the current date value in format ${
        currentFormat || "[current format]"
      } and convert it to format ${requiredFormat || "[required format]"}`;
    }
    if (mapping.mapping_type === "ignore") {
      return "";
    }
    return mapping.transformation_rule || "";
  };

  const saveMappings = async () => {
    if (!migration || !targetSchema) return;

    setSaving(true);
    try {
      // Build table mappings for all tables, using current mappings for selected table
      const tableMappings: any = {};
      const currentTableName =
        selectedTable && targetSchema
          ? targetSchema.tables?.find((t) => t.table_id === selectedTable)?.name
          : null;

      Object.keys(allGeneratedMappings).forEach((tableName) => {
        const fieldMappings =
          tableName === currentTableName
            ? mappings
            : allGeneratedMappings[tableName].field_mappings || [];

        tableMappings[tableName] = {
          target_table: tableName,
          operation: "TRANSFORM",
          field_mappings: fieldMappings.map((mapping: any) => ({
            source_table_id: mapping.source_table_id || "",
            source_column_id: mapping.source_column_id || "",
            source_field: mapping.source_field || "",
            target_field: mapping.target_field,
            data_type: mapping.target_type,
            confidence: mapping.confidence || 0,
            operation:
              mapping.mapping_type === "direct"
                ? "DIRECT_COPY"
                : mapping.mapping_type === "transformation"
                ? "TRANSFORM"
                : mapping.mapping_type === "constant"
                ? "CONSTANT_VALUE"
                : mapping.mapping_type === "natural_language"
                ? "NATURAL_LANGUAGE"
                : mapping.mapping_type === "table_function"
                ? "TABLE_FUNCTION"
                : mapping.mapping_type === "format_date"
                ? "FORMAT_DATE"
                : mapping.mapping_type === "ignore"
                ? "IGNORE"
                : "DIRECT_COPY",
            description: getDescriptiveDescription(mapping),
            ...(mapping.mapping_type === "constant" && {
              constant_value: mapping.transformation_rule,
            }),
          })),
        };
      });

      // Create mapping configuration
      const mappingConfig = {
        migration_id: migration.id,
        name: `${migration.job_name} Mappings`,
        description: `Field mappings for all tables`,
        source_schema: "source_analysis.yaml",
        target_schema: targetSchema.name,
        created_at: new Date().toISOString(),
        valid: validationScore === 100,
        table_mappings: tableMappings,
        global_python_code: scratchpadCode,
        natural_language_context: naturalLanguageContext,
      };

      // Save via API to S3
      await mappingsService.saveMappings(migration.id, mappingConfig);
      setHasUnsavedChanges(false);
      setShowSaveAlert(true);
      setTimeout(() => setShowSaveAlert(false), 5000);
    } catch (error) {
      console.error("Failed to save mappings:", error);
      alert("Failed to save mappings. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const loadExistingMappings = async (
    migrationId: string,
    sourceColumnsData?: any[],
    sourceTablesData?: any[]
  ): Promise<boolean> => {
    const existingMappings = await mappingsService.loadMappings(migrationId);

    if (existingMappings && existingMappings.table_mappings) {
      // Store all loaded mappings for all tables
      const allLoadedMappings: any = {};

      Object.keys(existingMappings.table_mappings).forEach((tableName) => {
        const tableMapping = existingMappings.table_mappings[tableName];
        const loadedMappings =
          tableMapping.field_mappings?.map((fm: any) => {
            const isConstant = fm.operation === "CONSTANT_VALUE";
            const sourceTableId =
              fm.source_table_id || tableMapping.source_table || "";
            const sourceColumnId = fm.source_column_id || "";

            // Find source table and column from sourceColumns array
            const sourceColumn = (sourceColumnsData || sourceColumns).find(
              (c) => c.column_id === sourceColumnId
            );
            const sourceTable = (sourceTablesData || sourceTables).find(
              (t) => t.table_id === sourceTableId
            );

            return {
              target_field: fm.target_field,
              target_type: fm.data_type,
              source_field: isConstant ? "" : fm.source_field,
              source_column_id: isConstant ? "" : sourceColumnId,
              source_table_id: isConstant ? "" : sourceTableId,
              source_table_name: isConstant
                ? ""
                : sourceColumn?.table_name || sourceTable?.table_name || "",
              source_field_type: sourceColumn?.data_type || "",
              mapping_type:
                fm.operation === "DIRECT_COPY"
                  ? "direct"
                  : fm.operation === "TRANSFORM"
                  ? "transformation"
                  : fm.operation === "CONSTANT_VALUE"
                  ? "constant"
                  : fm.operation === "NATURAL_LANGUAGE"
                  ? "natural_language"
                  : fm.operation === "TABLE_FUNCTION"
                  ? "table_function"
                  : fm.operation === "FORMAT_DATE"
                  ? "format_date"
                  : fm.operation === "IGNORE"
                  ? "ignore"
                  : "direct",
              transformation_rule:
                fm.constant_value ||
                (fm.operation === "FORMAT_DATE" && fm.description
                  ? // Extract formats from descriptive text back to pipe format
                    fm.description.match(
                      /format (.+?) and convert it to format (.+?)$/
                    )
                    ? fm.description.match(
                        /format (.+?) and convert it to format (.+?)$/
                      )?.[1] +
                      "|" +
                      fm.description.match(
                        /format (.+?) and convert it to format (.+?)$/
                      )?.[2]
                    : fm.description
                  : fm.description) ||
                "",
              confidence: fm.confidence || 0,
              validated: false,
            };
          }) || [];

        allLoadedMappings[tableName] = {
          target_table: tableName,
          operation: "TRANSFORM",
          field_mappings: loadedMappings,
        };
      });

      setAllGeneratedMappings(allLoadedMappings);
      setScratchpadCode(existingMappings.global_python_code || "");
      setNaturalLanguageContext(
        existingMappings.natural_language_context || ""
      );
      return true; // Successfully loaded existing mappings
    }

    return false; // No existing mappings found
  };

  if (loading) {
    return (
      <Box textAlign="center" padding={{ top: "xl", bottom: "xl" }}>
        <SpaceBetween direction="vertical" size="m">
          <Spinner size="large" />
          <Box variant="h3">Loading Mapping Configuration...</Box>
          <Box variant="p">
            Please wait while we load your migration data and mappings.
          </Box>
        </SpaceBetween>
      </Box>
    );
  }

  return (
    <SpaceBetween direction="vertical" size="l">
      {showSaveAlert && (
        <Alert
          type="success"
          dismissible
          onDismiss={() => setShowSaveAlert(false)}
        >
          Mappings saved successfully to S3!
        </Alert>
      )}
      {/* Global Actions */}
      <Container>
        <SpaceBetween direction="vertical" size="m">
          <SpaceBetween direction="horizontal" size="m">
            <Button
              onClick={handleGenerateMappings}
              loading={generating}
              disabled={
                loading ||
                generating ||
                !targetSchema ||
                sourceColumns.length === 0
              }
              variant="primary"
            >
              {generating ? "Generating..." : "Generate Mappings"}
            </Button>
            <Button
              onClick={handleValidateMappings}
              loading={validating}
              disabled={loading || validating || mappings.length === 0}
            >
              {validating ? "Validating..." : "Validate All Tables"}
            </Button>
            <Button
              variant="primary"
              onClick={saveMappings}
              loading={saving}
              disabled={
                loading ||
                Object.keys(allGeneratedMappings).length === 0 ||
                !hasUnsavedChanges
              }
            >
              Save Mappings
            </Button>
          </SpaceBetween>

          {validationResults.length > 0 && (
            <ColumnLayout columns={3}>
              <Box>
                <Box variant="awsui-key-label">Validation Score</Box>
                <Badge color={getValidationScoreColor(validationScore)}>
                  {validationScore.toFixed(1)}%
                </Badge>
              </Box>
              <Box>
                <Box variant="awsui-key-label">Status</Box>
                {validationScore >= 90 ? (
                  <StatusIndicator type="success">
                    Ready for Transformation
                  </StatusIndicator>
                ) : validationScore >= 70 ? (
                  <StatusIndicator type="info">
                    Needs Improvement
                  </StatusIndicator>
                ) : (
                  <StatusIndicator type="error">
                    Invalid Mappings
                  </StatusIndicator>
                )}
              </Box>
              <Box>
                <Box variant="awsui-key-label">Iteration Count</Box>
                <div>{iterationCount}</div>
              </Box>
            </ColumnLayout>
          )}
        </SpaceBetween>
      </Container>

      {/* Global Context */}
      <ExpandableSection headerText="Global Context" variant="container">
        <Tabs
          activeTabId={globalContextTabId}
          onChange={({ detail }) => setGlobalContextTabId(detail.activeTabId)}
          tabs={[
            {
              label: "Python Code",
              id: "python",
              content: (
                <SpaceBetween direction="vertical" size="m">
                  <Button
                    iconName="add-plus"
                    variant="link"
                    onClick={() => {
                      setScratchpadRefTable("");
                      setScratchpadRefColumn("");
                      setShowScratchpadReferenceModal(true);
                    }}
                  >
                    Insert Reference
                  </Button>
                  <Textarea
                    value={scratchpadCode}
                    onChange={({ detail }) => {
                      setScratchpadCode(detail.value);
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="# Define global functions and variables for use in mapping transformations
# These will be available to all table function mappings

# Example global functions:
# def format_phone(phone):
#     return phone.replace('-', '').replace('(', '').replace(')', '')
#
# def clean_name(name):
#     return name.strip().title()
"
                    rows={8}
                  />
                </SpaceBetween>
              ),
            },
            {
              label: "Natural Language Context",
              id: "natural",
              content: (
                <SpaceBetween direction="vertical" size="m">
                  <Button
                    iconName="add-plus"
                    variant="link"
                    onClick={() => {
                      setScratchpadRefTable("");
                      setScratchpadRefColumn("");
                      setShowScratchpadReferenceModal(true);
                    }}
                  >
                    Insert Reference
                  </Button>
                  <Textarea
                    value={naturalLanguageContext}
                    onChange={({ detail }) => {
                      setNaturalLanguageContext(detail.value);
                      setHasUnsavedChanges(true);
                    }}
                    placeholder="Describe global context and business rules in natural language.
This context will be available for natural language mapping transformations.

Example:
- Customer names should be formatted as Title Case
- Phone numbers should be in format (XXX) XXX-XXXX
- All email addresses should be lowercase
- Date fields should be in YYYY-MM-DD format"
                    rows={8}
                  />
                </SpaceBetween>
              ),
            },
          ]}
        />
      </ExpandableSection>

      {/* Table-Specific Configuration */}
      <Container>
        {/* Target Table Selection */}
        <FormField label="Select Target Table to View/Edit">
          <Select
            selectedOption={
              selectedTable
                ? tableOptions.find((opt) => opt.value === selectedTable) ||
                  null
                : null
            }
            onChange={({ detail }) => {
              const newTableId = detail.selectedOption?.value || "";

              // Save current table mappings before switching
              if (selectedTable && targetSchema && mappings.length > 0) {
                const currentTableName = targetSchema.tables?.find(
                  (t) => t.table_id === selectedTable
                )?.name;
                if (currentTableName) {
                  const updatedMappings = { ...allGeneratedMappings };
                  updatedMappings[currentTableName] = {
                    ...updatedMappings[currentTableName],
                    field_mappings: mappings,
                  };
                  setAllGeneratedMappings(updatedMappings);
                }
              }

              setSelectedTable(newTableId);

              // Load mappings for the selected table if available
              if (newTableId && allGeneratedMappings) {
                const tableName = targetSchema?.tables?.find(
                  (t) => t.table_id === newTableId
                )?.name;
                if (tableName && allGeneratedMappings[tableName]) {
                  setMappings(
                    allGeneratedMappings[tableName].field_mappings || []
                  );
                } else {
                  setMappings([]);
                }
              } else {
                setMappings([]);
              }

              // Load validation results for the new table if available
              if (newTableId !== selectedTable && allValidationResults) {
                const tableName = targetSchema?.tables?.find(
                  (t) => t.table_id === newTableId
                )?.name;
                if (tableName && allValidationResults[tableName]) {
                  setValidationResults(allValidationResults[tableName]);
                } else {
                  setValidationResults([]);
                }
              }
            }}
            options={tableOptions}
            placeholder="Choose a target table to view mappings"
            disabled={loading || !targetSchema}
          />
        </FormField>

        <Tabs
          activeTabId={activeTabId}
          onChange={({ detail }) => setActiveTabId(detail.activeTabId)}
          tabs={[
            {
              label: "Mapping Configuration",
              id: "mapping",
              content: (
                <SpaceBetween direction="vertical" size="l">
                  {/* Mapping Configuration */}
                  <Container
                    header={<Header variant="h2">Mapping Configuration</Header>}
                  >
                    {generating ? (
                      <Box
                        textAlign="center"
                        padding={{ top: "l", bottom: "l" }}
                      >
                        <SpaceBetween direction="vertical" size="s">
                          <Spinner size="large" />
                          <Box variant="p">Generating mappings...</Box>
                        </SpaceBetween>
                      </Box>
                    ) : mappings.length > 0 ? (
                      <Table
                        columnDefinitions={[
                          {
                            id: "target_field",
                            header: "Target Field",
                            cell: (item: any) => {
                              const validationResult = validationResults.find(
                                (v) => v.target_field === item.target_field
                              );
                              const isInvalid =
                                validationResult && !validationResult.is_valid;
                              return (
                                <span>
                                  {isInvalid && (
                                    <span
                                      style={{
                                        color: "red",
                                        marginRight: "4px",
                                      }}
                                    >
                                      *
                                    </span>
                                  )}
                                  {`${item.target_field}`}
                                </span>
                              );
                            },
                          },
                          {
                            id: "mapping_type",
                            header: "Mapping Type",
                            cell: (item: any) => {
                              const index = mappings.findIndex(
                                (m) => m.target_field === item.target_field
                              );
                              return (
                                <Select
                                  selectedOption={
                                    [
                                      { label: "Direct", value: "direct" },
                                      {
                                        label: "Transformation",
                                        value: "transformation",
                                      },
                                      {
                                        label: "Natural Language",
                                        value: "natural_language",
                                      },
                                      { label: "Constant", value: "constant" },
                                      {
                                        label: "Table Function",
                                        value: "table_function",
                                      },
                                      {
                                        label: "Format Date",
                                        value: "format_date",
                                      },
                                      { label: "Ignore", value: "ignore" },
                                    ].find(
                                      (opt) => opt.value === item.mapping_type
                                    ) || null
                                  }
                                  onChange={({ detail }) =>
                                    handleUpdateMapping(
                                      index,
                                      "mapping_type",
                                      detail.selectedOption?.value
                                    )
                                  }
                                  options={[
                                    { label: "Direct", value: "direct" },
                                    {
                                      label: "Transformation",
                                      value: "transformation",
                                    },
                                    {
                                      label: "Natural Language",
                                      value: "natural_language",
                                    },
                                    { label: "Constant", value: "constant" },
                                    {
                                      label: "Table Function",
                                      value: "table_function",
                                    },
                                    {
                                      label: "Format Date",
                                      value: "format_date",
                                    },
                                    { label: "Ignore", value: "ignore" },
                                  ]}
                                  expandToViewport
                                />
                              );
                            },
                          },
                          {
                            id: "source_mapping",
                            header: "Source Mapping",
                            cell: (item: any) => {
                              const index = mappings.findIndex(
                                (m) => m.target_field === item.target_field
                              );

                              // Dynamic content based on mapping type
                              if (item.mapping_type === "constant") {
                                return (
                                  <Box color="text-status-inactive">
                                    Not applicable for constant values
                                  </Box>
                                );
                              }

                              if (item.mapping_type === "natural_language") {
                                return (
                                  <Box color="text-status-inactive">
                                    Not applicable for natural language
                                  </Box>
                                );
                              }

                              if (item.mapping_type === "ignore") {
                                return (
                                  <Box color="text-status-inactive">
                                    Not applicable for ignored fields
                                  </Box>
                                );
                              }

                              if (item.mapping_type === "table_function") {
                                return (
                                  <Select
                                    selectedOption={
                                      item.source_table_id
                                        ? {
                                            label:
                                              item.source_table_name ||
                                              "Unknown Table",
                                            value: item.source_table_id,
                                          }
                                        : null
                                    }
                                    onChange={({ detail }) => {
                                      const newTableId =
                                        detail.selectedOption?.value || "";
                                      const table = sourceTables.find(
                                        (t) => t.table_id === newTableId
                                      );
                                      const updatedMappings = [...mappings];
                                      updatedMappings[index] = {
                                        ...updatedMappings[index],
                                        source_table_id: newTableId,
                                        source_table_name:
                                          table?.table_name || "",
                                      };
                                      setMappings(updatedMappings);
                                    }}
                                    options={sourceTables.map((table) => ({
                                      label: table.table_name,
                                      value: table.table_id,
                                    }))}
                                    placeholder="Select source table"
                                    expandToViewport
                                  />
                                );
                              }

                              return (
                                <SpaceBetween direction="vertical" size="xs">
                                  <Select
                                    selectedOption={
                                      item.source_table_id
                                        ? {
                                            label:
                                              item.source_table_name ||
                                              "Unknown Table",
                                            value: item.source_table_id,
                                          }
                                        : null
                                    }
                                    onChange={({ detail }) => {
                                      const newTableId =
                                        detail.selectedOption?.value || "";
                                      const table = sourceTables.find(
                                        (t) => t.table_id === newTableId
                                      );
                                      const updatedMappings = [...mappings];
                                      updatedMappings[index] = {
                                        ...updatedMappings[index],
                                        source_table_id: newTableId,
                                        source_table_name:
                                          table?.table_name || "",
                                        source_column_id: "",
                                        source_field: "",
                                        source_field_type: "",
                                      };
                                      setMappings(updatedMappings);
                                    }}
                                    options={sourceTables.map((table) => ({
                                      label: table.table_name,
                                      value: table.table_id,
                                    }))}
                                    placeholder="Select source table"
                                    expandToViewport
                                  />
                                  <Select
                                    selectedOption={
                                      item.source_column_id
                                        ? {
                                            label: item.source_field
                                              ? `${item.source_field} (${
                                                  item.source_field_type ||
                                                  "unknown"
                                                })`
                                              : "Unknown Column",
                                            value: item.source_column_id,
                                          }
                                        : null
                                    }
                                    onChange={({ detail }) => {
                                      const newColumnId =
                                        detail.selectedOption?.value || "";
                                      const column = sourceColumns.find(
                                        (col) => col.column_id === newColumnId
                                      );
                                      const updatedMappings = [...mappings];
                                      updatedMappings[index] = {
                                        ...updatedMappings[index],
                                        source_column_id: newColumnId,
                                        source_field: column?.column_name || "",
                                        source_table_name:
                                          column?.table_name || "",
                                        source_field_type:
                                          column?.data_type || "",
                                      };
                                      setMappings(updatedMappings);
                                    }}
                                    options={getSourceColumnOptions(
                                      item.source_table_id
                                    )}
                                    placeholder="Select source column"
                                    disabled={!item.source_table_id}
                                    expandToViewport
                                  />
                                </SpaceBetween>
                              );
                            },
                          },
                          {
                            id: "transformation_rule",
                            header: "Transformation Rule",
                            cell: (item: any) => {
                              const index = mappings.findIndex(
                                (m) => m.target_field === item.target_field
                              );
                              // Show text input for natural language and default, dropdown for transformation
                              if (item.mapping_type === "natural_language") {
                                return (
                                  <SpaceBetween direction="vertical" size="xs">
                                    <Button
                                      iconName="add-plus"
                                      variant="link"
                                      onClick={() => {
                                        setCurrentMappingIndex(index);
                                        setSelectedRefTable("");
                                        setSelectedRefColumn("");
                                        setShowReferenceModal(true);
                                      }}
                                    >
                                      Insert Reference
                                    </Button>
                                    <div style={{ position: "relative" }}>
                                      <Textarea
                                        value={item.transformation_rule || ""}
                                        onChange={({ detail }) =>
                                          handleUpdateMapping(
                                            index,
                                            "transformation_rule",
                                            detail.value
                                          )
                                        }
                                        placeholder="Describe the transformation in natural language. Click 'Insert Reference' to add {table.column} references."
                                        rows={3}
                                      />
                                      <div
                                        style={{
                                          position: "absolute",
                                          bottom: "8px",
                                          right: "8px",
                                        }}
                                      >
                                        <div title="Optimize prompt">
                                          <Button
                                            iconName="edit"
                                            variant="icon"
                                            ariaLabel="Optimize prompt"
                                            onClick={async () => {
                                              if (
                                                !item.transformation_rule?.trim()
                                              )
                                                return;
                                              try {
                                                const optimizedPrompt =
                                                  await mappingsService.optimizePrompt(
                                                    item.transformation_rule
                                                  );
                                                handleUpdateMapping(
                                                  index,
                                                  "transformation_rule",
                                                  optimizedPrompt
                                                );
                                              } catch (error) {
                                                console.error(
                                                  "Failed to optimize prompt:",
                                                  error
                                                );
                                              }
                                            }}
                                            disabled={
                                              !item.transformation_rule?.trim()
                                            }
                                          />
                                        </div>
                                      </div>
                                    </div>
                                  </SpaceBetween>
                                );
                              }

                              if (item.mapping_type === "constant") {
                                return (
                                  <Input
                                    value={item.transformation_rule || ""}
                                    onChange={({ detail }) =>
                                      handleUpdateMapping(
                                        index,
                                        "transformation_rule",
                                        detail.value
                                      )
                                    }
                                    placeholder="Enter default value"
                                  />
                                );
                              }

                              if (item.mapping_type === "table_function") {
                                return (
                                  <SpaceBetween direction="vertical" size="xs">
                                    <Button
                                      iconName="add-plus"
                                      variant="link"
                                      onClick={() => {
                                        setCurrentMappingIndex(index);
                                        setSelectedRefTable(
                                          item.source_table_id || ""
                                        );
                                        setSelectedRefColumn("");
                                        setShowReferenceModal(true);
                                      }}
                                      disabled={!item.source_table_id}
                                    >
                                      Insert Reference
                                    </Button>
                                    <Textarea
                                      value={item.transformation_rule || ""}
                                      onChange={({ detail }) =>
                                        handleUpdateMapping(
                                          index,
                                          "transformation_rule",
                                          detail.value
                                        )
                                      }
                                      placeholder="Write Python code to transform the selected table data. Use 'df' to reference the source table DataFrame. Click 'Insert Reference' to add column references."
                                      rows={6}
                                    />
                                  </SpaceBetween>
                                );
                              }

                              if (item.mapping_type === "ignore") {
                                return (
                                  <Box color="text-status-inactive">
                                    Field will be ignored
                                  </Box>
                                );
                              }

                              if (item.mapping_type === "format_date") {
                                const [currentFormat, requiredFormat] = (
                                  item.transformation_rule || "|"
                                ).split("|");
                                return (
                                  <SpaceBetween direction="vertical" size="xs">
                                    <FormField label="Current Date Format">
                                      <Input
                                        value={currentFormat || ""}
                                        onChange={({ detail }) => {
                                          const newRule = `${detail.value}|${
                                            requiredFormat || ""
                                          }`;
                                          handleUpdateMapping(
                                            index,
                                            "transformation_rule",
                                            newRule
                                          );
                                        }}
                                        placeholder="e.g., MM/dd/yyyy"
                                      />
                                    </FormField>
                                    <FormField label="Required Date Format">
                                      <Input
                                        value={requiredFormat || ""}
                                        onChange={({ detail }) => {
                                          const newRule = `${
                                            currentFormat || ""
                                          }|${detail.value}`;
                                          handleUpdateMapping(
                                            index,
                                            "transformation_rule",
                                            newRule
                                          );
                                        }}
                                        placeholder="e.g., yyyy-MM-dd"
                                      />
                                    </FormField>
                                  </SpaceBetween>
                                );
                              }

                              return (
                                <Select
                                  selectedOption={
                                    item.transformation_rule
                                      ? transformationOptions.find(
                                          (opt) =>
                                            opt.value ===
                                            item.transformation_rule
                                        ) || null
                                      : null
                                  }
                                  onChange={({ detail }) =>
                                    handleUpdateMapping(
                                      index,
                                      "transformation_rule",
                                      detail.selectedOption?.value || ""
                                    )
                                  }
                                  options={transformationOptions}
                                  placeholder="Select transformation"
                                  disabled={item.mapping_type === "direct"}
                                  expandToViewport
                                />
                              );
                            },
                          },
                        ]}
                        items={mappings}
                        loadingText="Loading mappings"
                      />
                    ) : (
                      <Box
                        textAlign="center"
                        padding={{ top: "l", bottom: "l" }}
                      >
                        <Box variant="p">
                          Click "Generate Mappings" to create mappings.
                        </Box>
                      </Box>
                    )}
                  </Container>
                </SpaceBetween>
              ),
            },
            {
              label: "Validation Results",
              id: "validation",
              content: (
                <SpaceBetween direction="vertical" size="l">
                  <Alert type="info">
                    Validation results show mappings for the currently selected
                    target table. Use "Validate All Tables" to validate all
                    mappings, then select different tables to view their
                    results.
                  </Alert>
                  <Container
                    header={<Header variant="h2">Validation Results</Header>}
                  >
                    {validationResults.length > 0 ? (
                      <Table
                        columnDefinitions={[
                          {
                            id: "target_field",
                            header: "Target Field",
                            cell: (item: any) => item.target_field,
                          },
                          {
                            id: "is_valid",
                            header: "Status",
                            cell: (item: any) =>
                              item.is_valid ? (
                                <StatusIndicator type="success">
                                  Valid
                                </StatusIndicator>
                              ) : (
                                <StatusIndicator type="error">
                                  Invalid
                                </StatusIndicator>
                              ),
                          },
                          {
                            id: "issues",
                            header: "Issues",
                            cell: (item: any) =>
                              item.issues.length > 0 ? (
                                <ul>
                                  {item.issues.map(
                                    (issue: string, i: number) => (
                                      <li key={i}>{issue}</li>
                                    )
                                  )}
                                </ul>
                              ) : (
                                "No issues"
                              ),
                          },
                        ]}
                        items={validationResults}
                        loadingText="Loading validation results"
                      />
                    ) : (
                      <Box
                        textAlign="center"
                        padding={{ top: "l", bottom: "l" }}
                      >
                        <Box variant="p">
                          No validation results available. Validate your
                          mappings first.
                        </Box>
                      </Box>
                    )}
                  </Container>

                  {validationResults.length > 0 && (
                    <Container
                      header={<Header variant="h2">Validation Summary</Header>}
                    >
                      <SpaceBetween direction="vertical" size="m">
                        <ColumnLayout columns={2}>
                          <Box>
                            <Box variant="awsui-key-label">Overall Score</Box>
                            <ProgressBar
                              value={validationScore}
                              additionalInfo={`${validationScore.toFixed(1)}%`}
                              description="Validation score"
                            />
                          </Box>
                          <Box>
                            <Box variant="awsui-key-label">Valid Mappings</Box>
                            <div>
                              {
                                validationResults.filter((r) => r.is_valid)
                                  .length
                              }{" "}
                              of {validationResults.length}
                            </div>
                          </Box>
                        </ColumnLayout>

                        <Alert
                          type={validationScore >= 90 ? "success" : "warning"}
                        >
                          {validationScore >= 90
                            ? "Your mappings are valid and ready for transformation."
                            : "Your mappings need improvement. Please fix the issues and validate again."}
                        </Alert>
                      </SpaceBetween>
                    </Container>
                  )}
                </SpaceBetween>
              ),
            },
          ]}
        />
      </Container>

      {/* Reference Insertion Modal */}
      <Modal
        onDismiss={() => setShowReferenceModal(false)}
        visible={showReferenceModal}
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => setShowReferenceModal(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (
                    selectedRefTable &&
                    selectedRefColumn &&
                    currentMappingIndex >= 0
                  ) {
                    const table = sourceTables.find(
                      (t) => t.table_id === selectedRefTable
                    );
                    const column = sourceColumns.find(
                      (c) => c.column_id === selectedRefColumn
                    );
                    const currentText =
                      mappings[currentMappingIndex].transformation_rule || "";
                    const newText =
                      currentText +
                      `{${table?.table_name}.${column?.column_name}}`;
                    handleUpdateMapping(
                      currentMappingIndex,
                      "transformation_rule",
                      newText
                    );
                  }
                  setShowReferenceModal(false);
                }}
                disabled={!selectedRefTable || !selectedRefColumn}
              >
                Insert Reference
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Insert Table/Column Reference"
        size="medium"
      >
        <SpaceBetween direction="vertical" size="m">
          {!selectedRefTable ? (
            <FormField label="Select Source Table">
              <Select
                selectedOption={
                  selectedRefTable
                    ? sourceTables.find((t) => t.table_id === selectedRefTable)
                      ? {
                          label: sourceTables.find(
                            (t) => t.table_id === selectedRefTable
                          )?.table_name,
                          value: selectedRefTable,
                        }
                      : null
                    : null
                }
                onChange={({ detail }) => {
                  setSelectedRefTable(detail.selectedOption?.value || "");
                  setSelectedRefColumn(""); // Reset column when table changes
                }}
                options={sourceTables.map((table) => ({
                  label: table.table_name,
                  value: table.table_id,
                }))}
                placeholder="Choose a source table"
              />
            </FormField>
          ) : (
            <FormField label="Source Table">
              <Box>
                {
                  sourceTables.find((t) => t.table_id === selectedRefTable)
                    ?.table_name
                }
              </Box>
            </FormField>
          )}

          <FormField label="Select Source Column">
            <Select
              selectedOption={
                selectedRefColumn && selectedRefTable
                  ? getSourceColumnOptions(selectedRefTable).find(
                      (opt) => opt.value === selectedRefColumn
                    ) || null
                  : null
              }
              onChange={({ detail }) => {
                setSelectedRefColumn(detail.selectedOption?.value || "");
              }}
              options={getSourceColumnOptions(selectedRefTable)}
              placeholder="Choose a source column"
              disabled={!selectedRefTable}
            />
          </FormField>
        </SpaceBetween>
      </Modal>

      {/* Scratchpad Reference Insertion Modal */}
      <Modal
        onDismiss={() => setShowScratchpadReferenceModal(false)}
        visible={showScratchpadReferenceModal}
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => setShowScratchpadReferenceModal(false)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (scratchpadRefTable) {
                    const table = sourceTables.find(
                      (t) => t.table_id === scratchpadRefTable
                    );
                    let reference = `{${table?.table_name}}`;

                    if (scratchpadRefColumn) {
                      const column = sourceColumns.find(
                        (c) => c.column_id === scratchpadRefColumn
                      );
                      reference = `{${table?.table_name}.${column?.column_name}}`;
                    }

                    if (globalContextTabId === "python") {
                      setScratchpadCode(scratchpadCode + reference);
                    } else {
                      setNaturalLanguageContext(
                        naturalLanguageContext + reference
                      );
                    }
                  }
                  setShowScratchpadReferenceModal(false);
                }}
                disabled={!scratchpadRefTable}
              >
                Insert Reference
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Insert Table/Column Reference"
        size="medium"
      >
        <SpaceBetween direction="vertical" size="m">
          <FormField label="Select Source Table">
            <Select
              selectedOption={
                scratchpadRefTable
                  ? sourceTables.find((t) => t.table_id === scratchpadRefTable)
                    ? {
                        label: sourceTables.find(
                          (t) => t.table_id === scratchpadRefTable
                        )?.table_name,
                        value: scratchpadRefTable,
                      }
                    : null
                  : null
              }
              onChange={({ detail }) => {
                setScratchpadRefTable(detail.selectedOption?.value || "");
                setScratchpadRefColumn("");
              }}
              options={sourceTables.map((table) => ({
                label: table.table_name,
                value: table.table_id,
              }))}
              placeholder="Choose a source table"
            />
          </FormField>

          <FormField
            label="Select Source Column (Optional)"
            description="Leave empty to reference entire table"
          >
            <Select
              selectedOption={
                scratchpadRefColumn && scratchpadRefTable
                  ? getSourceColumnOptions(scratchpadRefTable).find(
                      (opt) => opt.value === scratchpadRefColumn
                    ) || null
                  : null
              }
              onChange={({ detail }) => {
                setScratchpadRefColumn(detail.selectedOption?.value || "");
              }}
              options={getSourceColumnOptions(scratchpadRefTable)}
              placeholder="Choose a source column (optional)"
              disabled={!scratchpadRefTable}
            />
          </FormField>
        </SpaceBetween>
      </Modal>
    </SpaceBetween>
  );
};

export default MappingGeneration;
