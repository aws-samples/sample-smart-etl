import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Header,
  SpaceBetween,
  Button,
  Table,
  Box,
  Alert,
  Modal,
  Form,
  FormField,
  Input,
  Textarea,
  Link,
  Badge,
  ButtonDropdown,
} from "@cloudscape-design/components";
import apiService from "../services/api";
import { Schema, ApiHealthResponse } from "../types/schema";
import ImportSchemaModal from "./SchemaDefinition/modals/ImportSchemaModal";

const SchemaManager: React.FC = () => {
  const navigate = useNavigate();
  const [schemas, setSchemas] = useState<Schema[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>("");
  const [apiHealth, setApiHealth] = useState<ApiHealthResponse | null>(null);

  // Create schema modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newSchemaName, setNewSchemaName] = useState("");
  const [newSchemaDescription, setNewSchemaDescription] = useState("");
  const [createLoading, setCreateLoading] = useState(false);

  // Import schema modal state
  const [showImportModal, setShowImportModal] = useState(false);

  // Check API health on component mount
  useEffect(() => {
    //checkApiHealth();
    loadSchemas();
  }, []);

  const checkApiHealth = async () => {
    try {
      const health =
        (await apiService.checkSchemaApiHealth()) as ApiHealthResponse;
      setApiHealth(health);
      console.log("API Health:", health);
    } catch (error) {
      console.error("API Health Check Failed:", error);
      setError("Failed to connect to API service");
    }
  };

  const loadSchemas = async () => {
    setLoading(true);
    setError("");
    try {
      const schemasData = (await apiService.getSchemas()) as Schema[];
      setSchemas(schemasData);
    } catch (error) {
      setError(`Failed to load schemas: ${error}`);
      console.error("Load schemas error:", error);
    } finally {
      setLoading(false);
    }
  };

  const createSchema = async () => {
    if (!newSchemaName.trim()) {
      setError("Schema name is required");
      return;
    }

    setCreateLoading(true);
    setError("");
    try {
      await apiService.createSchema({
        name: newSchemaName,
        description: newSchemaDescription || undefined,
      });
      setNewSchemaName("");
      setNewSchemaDescription("");
      setShowCreateModal(false);
      await loadSchemas(); // Reload schemas
    } catch (error) {
      setError(`Failed to create schema: ${error}`);
      console.error("Create schema error:", error);
    } finally {
      setCreateLoading(false);
    }
  };

  const deleteSchema = async (schemaId: string) => {
    setLoading(true);
    setError("");
    try {
      await apiService.deleteSchema(schemaId);
      await loadSchemas(); // Reload schemas
    } catch (error) {
      setError(`Failed to delete schema: ${error}`);
      console.error("Delete schema error:", error);
    } finally {
      setLoading(false);
    }
  };

  const exportSchema = async (schemaId: string) => {
    try {
      console.log("Starting export for schema:", schemaId);
      const yamlContent = await apiService.exportSchema(schemaId);

      console.log("Received YAML content:", yamlContent);
      // Create and download file
      const blob = new Blob([yamlContent], { type: "application/x-yaml" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `schema_${schemaId}.yaml`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (error) {
      console.error("Export error:", error);
      setError(`Failed to export schema: ${error}`);
    }
  };

  const handleImportSchema = async (importedSchema: Schema) => {
    try {
      // Create the schema via API first
      const newSchema = (await apiService.createSchema({
        name: importedSchema.name,
        description: importedSchema.description,
      })) as any;

      // Get the new schema ID - try multiple possible property names
      const schemaId =
        newSchema?.schema_id || newSchema?.id || newSchema?.schemaId;

      if (!schemaId) {
        // If we can't get the ID from response, reload schemas and find it by name
        await loadSchemas();
        const reloadedSchemas = (await apiService.getSchemas()) as Schema[];
        const foundSchema = reloadedSchemas.find(
          (s) => s.name === importedSchema.name
        );

        if (!foundSchema) {
          throw new Error(
            "Schema was created but could not be found for updating"
          );
        }

        // Update with the found schema ID
        await apiService.updateSchema(foundSchema.schema_id, {
          tables: importedSchema.tables,
          processing_order: importedSchema.processing_order,
          processing_order_set: importedSchema.processing_order_set,
          table_count: importedSchema.table_count,
        });
      } else {
        // Update the schema with all the imported tables and data
        await apiService.updateSchema(schemaId, {
          tables: importedSchema.tables,
          processing_order: importedSchema.processing_order,
          processing_order_set: importedSchema.processing_order_set,
          table_count: importedSchema.table_count,
        });
      }

      // Reload schemas to reflect the changes
      await loadSchemas();

      setError(""); // Clear any previous errors

      // Show success message
      console.log(
        `Successfully imported schema "${importedSchema.name}" with ${importedSchema.tables.length} tables`
      );
    } catch (error) {
      console.error("Import schema error:", error);
      setError(`Failed to import schema: ${error}`);
    }
  };

  // Table column definitions
  const columnDefinitions = [
    {
      id: "name",
      header: "Schema Name",
      cell: (item: Schema) => (
        <Link
          href={`/schema-definition/${item.schema_id}`}
          onFollow={(event) => {
            event.preventDefault();
            navigate(`/schema-definition/${item.schema_id}`);
          }}
        >
          {item.name}
        </Link>
      ),
      sortingField: "name",
    },
    {
      id: "description",
      header: "Description",
      cell: (item: Schema) => item.description || "-",
    },
    {
      id: "tables",
      header: "Tables",
      cell: (item: Schema) => (
        <Badge color={item.table_count > 0 ? "green" : "grey"}>
          {item.table_count}
        </Badge>
      ),
    },
    {
      id: "processing_order",
      header: "Processing Order",
      cell: (item: Schema) => (
        <Badge color={item.processing_order_set ? "green" : "red"}>
          {item.processing_order_set ? "Set" : "Not Set"}
        </Badge>
      ),
    },
    {
      id: "updated",
      header: "Last Updated",
      cell: (item: Schema) => new Date(item.updated_at).toLocaleDateString(),
      sortingField: "updated_at",
    },
    {
      id: "actions",
      header: "Actions",
      cell: (item: Schema) => (
        <SpaceBetween direction="horizontal" size="xs">
          <Button
            variant="primary"
            onClick={() => navigate(`/schema-definition/${item.schema_id}`)}
          >
            Edit
          </Button>
          <ButtonDropdown
            variant="normal"
            expandToViewport={true}
            items={[
              {
                text: "Export YAML",
                id: "export",
              },
              { text: "Duplicate", id: "duplicate", disabled: true },
              { text: "Delete", id: "delete" },
            ]}
            onItemClick={(event) => {
              const action = event.detail.id;
              switch (action) {
                case "export":
                  exportSchema(item.schema_id);
                  break;
                case "delete":
                  if (
                    confirm(`Are you sure you want to delete "${item.name}"?`)
                  ) {
                    deleteSchema(item.schema_id);
                  }
                  break;
              }
            }}
            ariaLabel="More actions"
          >
            More
          </ButtonDropdown>
        </SpaceBetween>
      ),
      width: 200,
      minWidth: 160,
    },
  ];

  return (
    <>
      <SpaceBetween direction="vertical" size="l">
        <Header
          variant="h1"
          actions={
            <SpaceBetween direction="horizontal" size="xs">
              <Button onClick={loadSchemas} loading={loading}>
                Refresh
              </Button>
              <Button onClick={() => setShowImportModal(true)}>
                Import Schema
              </Button>
              <Button
                variant="primary"
                onClick={() => setShowCreateModal(true)}
              >
                Create Schema
              </Button>
            </SpaceBetween>
          }
        >
          Schema Management
        </Header>

        {/* API Health Status */}
        {apiHealth && (
          <Alert
            type={apiHealth.status === "healthy" ? "success" : "error"}
            statusIconAriaLabel={
              apiHealth.status === "healthy" ? "Success" : "Error"
            }
          >
            <strong>API Status:</strong>{" "}
            {apiHealth.status === "healthy" ? "Connected" : "Disconnected"}
            {" - "}
            {apiHealth.service}
            {apiHealth.auth?.bypass_auth && (
              <span>
                {" "}
                (Development Mode - Auth Bypass:{" "}
                {apiHealth.auth.bypass_auth ? "Enabled" : "Disabled"})
              </span>
            )}
          </Alert>
        )}

        {/* Error Display */}
        {error && (
          <Alert type="error" dismissible onDismiss={() => setError("")}>
            {error}
          </Alert>
        )}

        {/* Schemas Table */}
        <Table
          columnDefinitions={columnDefinitions}
          items={schemas}
          loading={loading}
          loadingText="Loading schemas..."
          sortingDisabled={false}
          variant="full-page"
          stickyHeader={true}
          resizableColumns={true}
          stripedRows={true}
          empty={
            <Box textAlign="center" color="inherit">
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                No schemas found.
              </Box>
              <Button onClick={() => setShowCreateModal(true)}>
                Create your first schema
              </Button>
            </Box>
          }
          header={
            <Header
              counter={`(${schemas.length})`}
              description="Manage your ETL schema definitions"
            >
              Schemas
            </Header>
          }
        />

        {/* Development Info - Only show when auth is bypassed */}
        {import.meta.env.VITE_APP_BYPASS_AUTH === "true" && (
          <Alert type="info">
            <SpaceBetween direction="vertical" size="xs">
              <Box variant="h4">Development Configuration</Box>
              <Box>
                <strong>Schema API:</strong>{" "}
                {import.meta.env.VITE_APP_API_ENDPOINT}
                <br />
                <strong>Auth Bypass:</strong>{" "}
                {import.meta.env.VITE_APP_BYPASS_AUTH}
                <br />
                <strong>Region:</strong> {import.meta.env.VITE_APP_REGION}
              </Box>
            </SpaceBetween>
          </Alert>
        )}
      </SpaceBetween>

      {/* Create Schema Modal */}
      <Modal
        onDismiss={() => setShowCreateModal(false)}
        visible={showCreateModal}
        closeAriaLabel="Close modal"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button variant="link" onClick={() => setShowCreateModal(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={createSchema}
                loading={createLoading}
              >
                Create Schema
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Create New Schema"
      >
        <Form>
          <SpaceBetween direction="vertical" size="l">
            <FormField
              label="Schema Name"
              constraintText="Enter a descriptive name for your schema"
              errorText={
                !newSchemaName.trim() && error
                  ? "Schema name is required"
                  : undefined
              }
            >
              <Input
                value={newSchemaName}
                onChange={({ detail }) => setNewSchemaName(detail.value)}
                placeholder="e.g., Customer Database Schema"
              />
            </FormField>
            <FormField
              label="Description"
              constraintText="Optional description of what this schema represents"
            >
              <Textarea
                value={newSchemaDescription}
                onChange={({ detail }) => setNewSchemaDescription(detail.value)}
                placeholder="e.g., Schema for customer data including orders, transactions, and relationships"
                rows={3}
              />
            </FormField>
          </SpaceBetween>
        </Form>
      </Modal>

      {/* Import Schema Modal */}
      <ImportSchemaModal
        visible={showImportModal}
        onDismiss={() => setShowImportModal(false)}
        onImport={handleImportSchema}
      />
    </>
  );
};

export default SchemaManager;
