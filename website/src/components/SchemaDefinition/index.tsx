import {
  Alert,
  Box,
  Button,
  ButtonDropdown,
  Container,
  Header,
  Link,
  SpaceBetween,
  StatusIndicator,
  Tabs,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import apiService from "../../services/api";
import { Schema, ValidationResponse } from "../../types/schema";
import FormBuilder from "./FormBuilder";
import ProcessingOrderManager from "./ProcessingOrderManager";
import VisualBuilder from "./VisualBuilder";

const SchemaDefinition: React.FC = () => {
  const { schemaId } = useParams<{ schemaId: string }>();
  const navigate = useNavigate();
  const [schema, setSchema] = useState<Schema | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [validationResult, setValidationResult] =
    useState<ValidationResponse | null>(null);
  const [validating, setValidating] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [originalSchema, setOriginalSchema] = useState<Schema | null>(null);

  useEffect(() => {
    if (schemaId) {
      loadSchema(schemaId);
    }
  }, [schemaId]);

  const loadSchema = async (id: string) => {
    setLoading(true);
    setError("");
    try {
      const schemaData = (await apiService.getSchema(id)) as Schema;
      setSchema(schemaData);
      setOriginalSchema(JSON.parse(JSON.stringify(schemaData)));
      setHasUnsavedChanges(false);
    } catch (error) {
      setError(`Failed to load schema: ${error}`);
      console.error("Load schema error:", error);
    } finally {
      setLoading(false);
    }
  };

  const saveSchema = async () => {
    if (!schema || !schemaId) return;

    setSaving(true);
    setError("");
    try {
      // Ensure processing order is always set, use table order if not explicitly set
      const defaultProcessingOrder =
        schema.tables?.map((table) => table.table_id) || [];
      const processingOrder = schema.processing_order?.length
        ? schema.processing_order
        : defaultProcessingOrder;

      const saveData = {
        name: schema.name,
        description: schema.description,
        tables: schema.tables,
        processing_order: processingOrder,
        processing_order_set: processingOrder.length > 0,
        table_count: schema.tables?.length || 0,
      };

      console.log(
        "Saving schema:",
        saveData.name,
        "with",
        saveData.tables?.length || 0,
        "tables"
      );
      console.log(
        "Processing order:",
        saveData.processing_order,
        "Set:",
        saveData.processing_order_set
      );

      // Save the complete schema including tables, columns, relationships, and processing order
      await apiService.updateSchema(schemaId, saveData);

      // Show success message
      console.log(
        "Schema saved successfully with",
        schema.tables?.length || 0,
        "tables"
      );
      console.log(
        "Processing order saved:",
        schema.processing_order?.length || 0,
        "tables ordered"
      );
      setSaveSuccess(true);

      // Hide success message after 3 seconds
      setTimeout(() => setSaveSuccess(false), 3000);

      // Reset unsaved changes and update original schema
      setHasUnsavedChanges(false);
      setOriginalSchema(JSON.parse(JSON.stringify(schema)));
    } catch (error) {
      setError(`Failed to save schema: ${error}`);
      console.error("Save schema error:", error);
    } finally {
      setSaving(false);
    }
  };

  const validateSchema = async () => {
    if (!schema || !schemaId) return;

    setValidating(true);
    setError("");
    try {
      const result = (await apiService.validateSchema(
        schemaId
      )) as ValidationResponse;
      setValidationResult(result);
    } catch (error) {
      setError(`Failed to validate schema: ${error}`);
      console.error("Validation error:", error);
    } finally {
      setValidating(false);
    }
  };

  const exportSchema = async (type: "full" | "reduced" = "full") => {
    if (!schema || !schemaId) return;

    try {
      console.log(`Exporting ${type} schema:`, schema.name);
      console.log("Schema processing_order:", schema.processing_order);
      console.log("Schema processing_order_set:", schema.processing_order_set);

      // Call appropriate API based on export type
      const yamlContent =
        type === "reduced"
          ? await apiService.exportSchemaReduced(schemaId)
          : await apiService.exportSchema(schemaId);

      // Create and trigger download
      const blob = new Blob([yamlContent], { type: "application/x-yaml" });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;

      // Create timestamp: YYYYMMDD_HHMMSS
      const timestamp = new Date()
        .toISOString()
        .replace(/[-:]/g, "")
        .replace(/\..+/, "")
        .replace("T", "_");

      const typePrefix = type === "reduced" ? "reduced" : "full";
      link.download = `${schema.name.replace(
        /[^a-zA-Z0-9]/g,
        "_"
      )}_schema_${typePrefix}_${timestamp}.yaml`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      console.log(`✅ ${type} schema exported successfully`);

      // Show success message with specific export details
      const exportTypeDescription =
        type === "reduced" ? "reduced (LLM-friendly)" : "full (complete)";
      const exportMessage = `✅ Schema "${schema.name}" exported as ${exportTypeDescription} format! File downloaded and saved to S3 for backup.`;
      alert(exportMessage);
    } catch (error) {
      setError(`Failed to export ${type} schema: ${error}`);
      console.error(`${type} export error:`, error);
    }
  };

  const generateProcessingOrder = () => {
    if (!schema?.tables?.length) return;

    // Simple topological sort based on relationships
    const visited = new Set<string>();
    const processingOrder: string[] = [];

    const visitTable = (tableId: string) => {
      if (visited.has(tableId)) return;
      visited.add(tableId);

      const table = schema.tables.find((t) => t.table_id === tableId);
      if (!table) return;

      // First process tables that this table depends on (foreign key references)
      table.relationships?.forEach((rel) => {
        if (rel.type === "many-to-one" && !visited.has(rel.to_table_id)) {
          visitTable(rel.to_table_id);
        }
      });

      processingOrder.push(tableId);
    };

    // Visit all tables
    schema.tables.forEach((table) => {
      visitTable(table.table_id);
    });

    // Update schema with processing order
    const updatedSchema = {
      ...schema,
      processing_order: processingOrder,
      processing_order_set: true,
    };

    setSchema(updatedSchema);
  };

  // Tab definitions for the schema builder
  const tabs = [
    {
      label: "Visual Builder",
      id: "visual",
      content: schema ? (
        <VisualBuilder
          schema={schema}
          onSchemaUpdate={(updatedSchema) => {
            setSchema(updatedSchema);
            setHasUnsavedChanges(true);
          }}
          loading={loading}
        />
      ) : (
        <Box padding="l">
          <StatusIndicator type="loading">Loading schema...</StatusIndicator>
        </Box>
      ),
    },
    {
      label: "Form Builder",
      id: "form",
      content: schema ? (
        <FormBuilder
          schema={schema}
          onSchemaUpdate={(updatedSchema) => {
            setSchema(updatedSchema);
            setHasUnsavedChanges(true);
          }}
          loading={loading}
        />
      ) : (
        <Box padding="l">
          <StatusIndicator type="loading">Loading schema...</StatusIndicator>
        </Box>
      ),
    },
    {
      label: "Tables",
      id: "tables",
      content: (
        <Box padding="l">
          <SpaceBetween direction="vertical" size="m">
            <Header
              variant="h3"
              actions={
                <Button variant="primary" disabled>
                  Add Table
                </Button>
              }
            >
              Tables ({schema?.tables?.length || 0})
            </Header>
            {schema?.tables && schema.tables.length > 0 ? (
              <div>
                {schema.tables.map((table) => (
                  <Box
                    key={table.table_id}
                    margin={{ bottom: "m" }}
                    padding="m"
                    variant="awsui-key-label"
                  >
                    <Header variant="h3">{table.name}</Header>
                    <Box>
                      <strong>Columns:</strong> {table.columns?.length || 0}
                      {table.description && (
                        <div>
                          <strong>Description:</strong> {table.description}
                        </div>
                      )}
                    </Box>
                  </Box>
                ))}
              </div>
            ) : (
              <Box textAlign="center" color="text-body-secondary">
                No tables defined yet. Use the Visual Builder to add tables.
              </Box>
            )}
          </SpaceBetween>
        </Box>
      ),
    },
    {
      label: "Relationships",
      id: "relationships",
      content: (
        <Box padding="l">
          <SpaceBetween direction="vertical" size="m">
            <Header variant="h3">
              Relationships (
              {schema?.tables?.reduce(
                (count, table) => count + (table.relationships?.length || 0),
                0
              ) || 0}
              )
            </Header>
            {schema?.tables &&
            schema.tables.some(
              (table) => table.relationships && table.relationships.length > 0
            ) ? (
              <div>
                {schema.tables.map((table) =>
                  table.relationships && table.relationships.length > 0 ? (
                    <Box
                      key={table.table_id}
                      margin={{ bottom: "m" }}
                      padding="m"
                      variant="awsui-key-label"
                    >
                      <Header variant="h3">{table.name}</Header>
                      {table.relationships.map((relationship) => {
                        const targetTable = schema.tables.find(
                          (t) => t.table_id === relationship.to_table_id
                        );
                        const sourceColumn = table.columns.find(
                          (c) => c.column_id === relationship.from_column_id
                        );
                        const targetColumn = targetTable?.columns.find(
                          (c) => c.column_id === relationship.to_column_id
                        );

                        return (
                          <Box
                            key={relationship.relationship_id}
                            padding={{ left: "m", bottom: "s" }}
                          >
                            <SpaceBetween direction="horizontal" size="s">
                              <Box>
                                <strong>{sourceColumn?.name}</strong> →{" "}
                                <strong>
                                  {targetTable?.name}.{targetColumn?.name}
                                </strong>
                              </Box>
                              <Box>
                                <span
                                  style={{
                                    padding: "2px 6px",
                                    backgroundColor: "#e3f2fd",
                                    borderRadius: "4px",
                                    fontSize: "12px",
                                  }}
                                >
                                  {relationship.type.replace("-", ":")}
                                </span>
                              </Box>
                            </SpaceBetween>
                            {relationship.name && (
                              <Box variant="small" color="text-body-secondary">
                                {relationship.name}
                              </Box>
                            )}
                          </Box>
                        );
                      })}
                    </Box>
                  ) : null
                )}
              </div>
            ) : (
              <Box textAlign="center" color="text-body-secondary">
                No relationships defined yet. Use the Visual Builder to create
                relationships between tables.
              </Box>
            )}
          </SpaceBetween>
        </Box>
      ),
    },
    {
      label: "Processing Order",
      id: "processing",
      content: schema ? (
        <Box padding="l">
          <ProcessingOrderManager
            schema={schema}
            onProcessingOrderUpdate={(processingOrder) => {
              const updatedSchema = {
                ...schema,
                processing_order: processingOrder,
                processing_order_set: true,
              };
              setSchema(updatedSchema);
              setHasUnsavedChanges(true);
            }}
          />
        </Box>
      ) : (
        <Box padding="l">
          <StatusIndicator type="loading">Loading schema...</StatusIndicator>
        </Box>
      ),
    },
    {
      label: "Validation",
      id: "validation",
      content: (
        <Box padding="l">
          <SpaceBetween direction="vertical" size="m">
            <Header
              variant="h3"
              actions={
                <Button
                  variant="primary"
                  onClick={validateSchema}
                  loading={validating}
                  disabled={!schema?.tables?.length}
                >
                  Validate Schema
                </Button>
              }
            >
              Schema Validation
            </Header>

            {validationResult ? (
              <div>
                {validationResult.is_valid ? (
                  <Alert type="success">
                    ✅ Schema validation passed! Your schema is ready for ETL
                    execution.
                  </Alert>
                ) : (
                  <Alert type="error">
                    ❌ Schema validation failed. Please fix the errors below.
                  </Alert>
                )}

                {validationResult.errors &&
                  validationResult.errors.length > 0 && (
                    <Box margin={{ top: "m" }}>
                      <Header variant="h3">
                        Errors ({validationResult.errors.length})
                      </Header>
                      {validationResult.errors.map((error, index) => (
                        <Alert key={index} type="error" header={error.type}>
                          {error.message}
                          {error.table_id && (
                            <Box variant="small">
                              Table:{" "}
                              {schema?.tables.find(
                                (t) => t.table_id === error.table_id
                              )?.name || error.table_id}
                            </Box>
                          )}
                        </Alert>
                      ))}
                    </Box>
                  )}

                {validationResult.warnings &&
                  validationResult.warnings.length > 0 && (
                    <Box margin={{ top: "m" }}>
                      <Header variant="h3">
                        Warnings ({validationResult.warnings.length})
                      </Header>
                      {validationResult.warnings.map((warning, index) => (
                        <Alert key={index} type="warning" header={warning.type}>
                          {warning.message}
                        </Alert>
                      ))}
                    </Box>
                  )}

                {validationResult.suggestions &&
                  validationResult.suggestions.length > 0 && (
                    <Box margin={{ top: "m" }}>
                      <Header variant="h3">
                        Suggestions ({validationResult.suggestions.length})
                      </Header>
                      {validationResult.suggestions.map((suggestion, index) => (
                        <Alert key={index} type="info" header={suggestion.type}>
                          {suggestion.message}
                        </Alert>
                      ))}
                    </Box>
                  )}
              </div>
            ) : (
              <Box>
                <Box margin={{ bottom: "m" }}>
                  Schema validation will check for:
                </Box>
                <ul>
                  <li>
                    <strong>Table naming conventions:</strong> Valid table names
                    and no duplicates
                  </li>
                  <li>
                    <strong>Column integrity:</strong> Valid column names,
                    types, and constraints
                  </li>
                  <li>
                    <strong>Primary key requirements:</strong> Each table should
                    have a primary key
                  </li>
                  <li>
                    <strong>Relationship integrity:</strong> Foreign keys
                    reference existing columns
                  </li>
                  <li>
                    <strong>Processing order:</strong> No circular dependencies
                    in table relationships
                  </li>
                  <li>
                    <strong>Data type consistency:</strong> Compatible data
                    types across relationships
                  </li>
                </ul>
                {schema?.tables?.length ? (
                  <Box margin={{ top: "m" }}>
                    <Alert type="info">
                      Ready to validate {schema.tables.length} tables with{" "}
                      {schema.tables.reduce(
                        (count, table) =>
                          count + (table.relationships?.length || 0),
                        0
                      )}{" "}
                      relationships.
                    </Alert>
                  </Box>
                ) : (
                  <Box margin={{ top: "m" }}>
                    <Alert type="warning">
                      No tables found. Add tables in the Visual Builder before
                      validating.
                    </Alert>
                  </Box>
                )}
              </Box>
            )}
          </SpaceBetween>
        </Box>
      ),
    },
  ];

  if (!schemaId) {
    return (
      <Container>
        <Header variant="h1">Schema Definition</Header>
        <Box>
          <Alert type="info">
            Select a schema from the <Link href="/">Schema Management</Link>{" "}
            page to begin editing, or create a new schema to start building your
            data model.
          </Alert>
        </Box>
      </Container>
    );
  }

  return (
    <SpaceBetween direction="vertical" size="l">
      <Header
        variant="h1"
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button onClick={() => navigate("/")}>Back to Schema List</Button>
            <Button
              onClick={saveSchema}
              loading={saving}
              disabled={!schema || !hasUnsavedChanges}
            >
              Save Schema
            </Button>
            <ButtonDropdown
              variant="primary"
              disabled={!schema?.tables?.length}
              items={[
                {
                  id: "full",
                  text: "Export Full Schema",
                  description:
                    "Complete schema with all metadata (for editing)",
                },
                /*{
                  id: "reduced",
                  text: "Export Reduced Schema",
                  description:
                    "Simplified schema (LLM-friendly for data migration)",
                },*/
              ]}
              onItemClick={(event) => {
                if (event.detail.id === "full") {
                  exportSchema("full");
                } else if (event.detail.id === "reduced") {
                  exportSchema("reduced");
                }
              }}
            >
              Export YAML
            </ButtonDropdown>
          </SpaceBetween>
        }
      >
        {loading ? (
          <StatusIndicator type="loading">Loading schema...</StatusIndicator>
        ) : (
          schema?.name || "Schema Definition"
        )}
      </Header>

      {error && (
        <Alert type="error" dismissible onDismiss={() => setError("")}>
          {error}
        </Alert>
      )}

      {saveSuccess && (
        <Alert
          type="success"
          dismissible
          onDismiss={() => setSaveSuccess(false)}
        >
          ✅ Schema saved successfully! All tables, columns, relationships, and
          processing order have been saved.
        </Alert>
      )}

      {schema && (
        <Box>
          <SpaceBetween direction="horizontal" size="l">
            <Box>
              <strong>Tables:</strong> {schema.tables?.length || 0}
            </Box>
            <Box>
              <strong>Processing Order:</strong>{" "}
              {schema.processing_order_set ? "✅ Set" : "❌ Not Set"}
            </Box>
            <Box>
              <strong>Last Updated:</strong>{" "}
              {new Date(schema.updated_at).toLocaleString()}
            </Box>
          </SpaceBetween>
        </Box>
      )}

      <Tabs tabs={tabs} variant="container" />
    </SpaceBetween>
  );
};

export default SchemaDefinition;
