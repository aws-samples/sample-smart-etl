import {
  Alert,
  Badge,
  Box,
  Button,
  ButtonDropdown,
  Checkbox,
  Container,
  Form,
  FormField,
  Header,
  Input,
  Modal,
  Select,
  SpaceBetween,
  Table,
  Tabs,
  Textarea,
} from "@cloudscape-design/components";
import React, { useCallback, useState } from "react";
import "./FormBuilder.css";
import {
  Column,
  ColumnType,
  Relationship,
  RelationshipType,
  Schema,
  Table as SchemaTable,
} from "../../types/schema";

interface FormBuilderProps {
  schema: Schema;
  onSchemaUpdate: (schema: Schema) => void;
  loading?: boolean;
}

interface TableFormData {
  name: string;
  description: string;
}

interface ColumnFormData {
  name: string;
  type: ColumnType;
  description: string;
  nullable: boolean;
  primary_key: boolean;
  unique: boolean;
  foreign_key: boolean;
  default_value: string;
}

interface RelationshipFormData {
  name: string;
  type: RelationshipType;
  from_table_id: string;
  from_column_id: string;
  to_table_id: string;
  to_column_id: string;
  on_delete: string;
  on_update: string;
}

const FormBuilder: React.FC<FormBuilderProps> = ({
  schema,
  onSchemaUpdate,
  loading = false,
}) => {
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);
  const [tableSearchTerm, setTableSearchTerm] = useState<string>("");
  const [showCreateTableModal, setShowCreateTableModal] = useState(false);
  const [showEditTableModal, setShowEditTableModal] = useState(false);
  const [showCreateColumnModal, setShowCreateColumnModal] = useState(false);
  const [showCreateRelationshipModal, setShowCreateRelationshipModal] =
    useState(false);
  const [editingColumn, setEditingColumn] = useState<Column | null>(null);
  const [editingTable, setEditingTable] = useState<SchemaTable | null>(null);
  const [editingRelationship, setEditingRelationship] =
    useState<Relationship | null>(null);

  // Form data states
  const [tableFormData, setTableFormData] = useState<TableFormData>({
    name: "",
    description: "",
  });

  const [columnFormData, setColumnFormData] = useState<ColumnFormData>({
    name: "",
    type: "string",
    description: "",
    nullable: true,
    primary_key: false,
    unique: false,
    foreign_key: false,
    default_value: "",
  });

  const [relationshipFormData, setRelationshipFormData] =
    useState<RelationshipFormData>({
      name: "",
      type: "many-to-one",
      from_table_id: "",
      from_column_id: "",
      to_table_id: "",
      to_column_id: "",
      on_delete: "RESTRICT",
      on_update: "RESTRICT",
    });

  // Data type options
  const columnTypeOptions = [
    { label: "String (VARCHAR)", value: "string" },
    { label: "Text (TEXT)", value: "text" },
    { label: "Integer (INT)", value: "integer" },
    { label: "Big Integer (BIGINT)", value: "bigint" },
    { label: "Float", value: "float" },
    { label: "Double", value: "double" },
    { label: "Decimal", value: "decimal" },
    { label: "Boolean", value: "boolean" },
    { label: "Date", value: "date" },
    { label: "DateTime", value: "datetime" },
    { label: "Timestamp", value: "timestamp" },
    { label: "JSON", value: "json" },
  ];

  const relationshipTypeOptions = [
    { label: "Many-to-One (∞:1)", value: "many-to-one" },
    { label: "One-to-Many (1:∞)", value: "one-to-many" },
    { label: "One-to-One (1:1)", value: "one-to-one" },
    { label: "Many-to-Many (∞:∞)", value: "many-to-many" },
  ];

  const constraintActionOptions = [
    { label: "RESTRICT", value: "RESTRICT" },
    { label: "CASCADE", value: "CASCADE" },
    { label: "SET NULL", value: "SET NULL" },
    { label: "NO ACTION", value: "NO ACTION" },
  ];

  const selectedTable = selectedTableId
    ? schema.tables.find((t) => t.table_id === selectedTableId)
    : null;

  // Table management functions
  const handleCreateTable = useCallback(() => {
    if (!tableFormData.name.trim()) return;

    const newTable: SchemaTable = {
      table_id: `table_${Date.now()}`,
      name: tableFormData.name.trim(),
      description: tableFormData.description.trim(),
      columns: [],
      relationships: [],
    };

    const updatedSchema = {
      ...schema,
      tables: [...schema.tables, newTable],
      table_count: (schema.table_count || 0) + 1,
    };

    onSchemaUpdate(updatedSchema);
    setShowCreateTableModal(false);
    setTableFormData({ name: "", description: "" });
    setSelectedTableId(newTable.table_id);
  }, [tableFormData, schema, onSchemaUpdate]);

  const handleEditTable = useCallback(() => {
    if (!editingTable || !tableFormData.name.trim()) return;

    const updatedTables = schema.tables.map((table) =>
      table.table_id === editingTable.table_id
        ? {
            ...table,
            name: tableFormData.name.trim(),
            description: tableFormData.description.trim(),
          }
        : table
    );

    const updatedSchema = {
      ...schema,
      tables: updatedTables,
    };

    onSchemaUpdate(updatedSchema);
    setShowEditTableModal(false);
    setEditingTable(null);
    setTableFormData({ name: "", description: "" });
  }, [editingTable, tableFormData, schema, onSchemaUpdate]);

  const handleDeleteTable = useCallback(
    (tableId: string) => {
      if (
        !confirm(
          "Are you sure you want to delete this table and all its relationships?"
        )
      ) {
        return;
      }

      const updatedTables = schema.tables.filter((t) => t.table_id !== tableId);

      // Remove relationships that reference this table
      updatedTables.forEach((table) => {
        table.relationships =
          table.relationships?.filter((rel) => rel.to_table_id !== tableId) ||
          [];
      });

      const updatedSchema = {
        ...schema,
        tables: updatedTables,
        table_count: updatedTables.length,
      };

      onSchemaUpdate(updatedSchema);

      if (selectedTableId === tableId) {
        setSelectedTableId(null);
      }
    },
    [schema, onSchemaUpdate, selectedTableId]
  );

  // Column management functions
  const handleCreateColumn = useCallback(() => {
    if (!selectedTable || !columnFormData.name.trim()) return;

    const newColumn: Column = {
      column_id: `col_${Date.now()}`,
      name: columnFormData.name.trim(),
      type: columnFormData.type,
      description: columnFormData.description.trim(),
      nullable: columnFormData.nullable,
      mandatory: !columnFormData.nullable,
      default_value: columnFormData.default_value.trim() || undefined,
      constraints: {
        primary_key: columnFormData.primary_key,
        foreign_key: columnFormData.foreign_key,
        unique: columnFormData.unique,
      },
    };

    const updatedTables = schema.tables.map((table) =>
      table.table_id === selectedTable.table_id
        ? {
            ...table,
            columns: [...table.columns, newColumn],
          }
        : table
    );

    const updatedSchema = {
      ...schema,
      tables: updatedTables,
    };

    onSchemaUpdate(updatedSchema);
    setShowCreateColumnModal(false);
    setColumnFormData({
      name: "",
      type: "string",
      description: "",
      nullable: true,
      primary_key: false,
      unique: false,
      foreign_key: false,
      default_value: "",
    });
  }, [selectedTable, columnFormData, schema, onSchemaUpdate]);

  const handleEditColumn = useCallback(() => {
    if (!selectedTable || !editingColumn || !columnFormData.name.trim()) return;

    const updatedColumn: Column = {
      ...editingColumn,
      name: columnFormData.name.trim(),
      type: columnFormData.type,
      description: columnFormData.description.trim(),
      nullable: columnFormData.nullable,
      mandatory: !columnFormData.nullable,
      default_value: columnFormData.default_value.trim() || undefined,
      constraints: {
        primary_key: columnFormData.primary_key,
        foreign_key: columnFormData.foreign_key,
        unique: columnFormData.unique,
      },
    };

    const updatedTables = schema.tables.map((table) =>
      table.table_id === selectedTable.table_id
        ? {
            ...table,
            columns: table.columns.map((col) =>
              col.column_id === editingColumn.column_id ? updatedColumn : col
            ),
          }
        : table
    );

    const updatedSchema = {
      ...schema,
      tables: updatedTables,
    };

    onSchemaUpdate(updatedSchema);
    setShowCreateColumnModal(false);
    setEditingColumn(null);
    setColumnFormData({
      name: "",
      type: "string",
      description: "",
      nullable: true,
      primary_key: false,
      unique: false,
      foreign_key: false,
      default_value: "",
    });
  }, [selectedTable, editingColumn, columnFormData, schema, onSchemaUpdate]);

  const handleDeleteColumn = useCallback(
    (columnId: string) => {
      if (
        !selectedTable ||
        !confirm("Are you sure you want to delete this column?")
      ) {
        return;
      }

      const updatedTables = schema.tables.map((table) =>
        table.table_id === selectedTable.table_id
          ? {
              ...table,
              columns: table.columns.filter(
                (col) => col.column_id !== columnId
              ),
            }
          : table
      );

      const updatedSchema = {
        ...schema,
        tables: updatedTables,
      };

      onSchemaUpdate(updatedSchema);
    },
    [selectedTable, schema, onSchemaUpdate]
  );

  // Relationship management functions
  const handleCreateRelationship = useCallback(() => {
    if (
      !relationshipFormData.from_table_id ||
      !relationshipFormData.to_table_id
    )
      return;

    const fromTable = schema.tables.find(
      (t) => t.table_id === relationshipFormData.from_table_id
    );
    if (!fromTable) return;

    const newRelationship: Relationship = {
      relationship_id: `rel_${Date.now()}`,
      name: relationshipFormData.name.trim() || undefined,
      type: relationshipFormData.type,
      from_column_id: relationshipFormData.from_column_id,
      to_table_id: relationshipFormData.to_table_id,
      to_column_id: relationshipFormData.to_column_id,
      on_delete: relationshipFormData.on_delete as any,
      on_update: relationshipFormData.on_update as any,
    };

    const updatedTables = schema.tables.map((table) =>
      table.table_id === fromTable.table_id
        ? {
            ...table,
            relationships: [...(table.relationships || []), newRelationship],
          }
        : table
    );

    const updatedSchema = {
      ...schema,
      tables: updatedTables,
    };

    onSchemaUpdate(updatedSchema);
    setShowCreateRelationshipModal(false);
    setRelationshipFormData({
      name: "",
      type: "many-to-one",
      from_table_id: "",
      from_column_id: "",
      to_table_id: "",
      to_column_id: "",
      on_delete: "RESTRICT",
      on_update: "RESTRICT",
    });
  }, [relationshipFormData, schema, onSchemaUpdate]);

  // Relationship management functions
  const handleEditRelationship = useCallback(() => {
    if (
      !editingRelationship ||
      !relationshipFormData.from_table_id ||
      !relationshipFormData.to_table_id
    )
      return;

    const fromTable = schema.tables.find(
      (t) => t.table_id === relationshipFormData.from_table_id
    );
    if (!fromTable) return;

    const updatedRelationship: Relationship = {
      ...editingRelationship,
      name: relationshipFormData.name.trim() || undefined,
      type: relationshipFormData.type,
      from_column_id: relationshipFormData.from_column_id,
      to_table_id: relationshipFormData.to_table_id,
      to_column_id: relationshipFormData.to_column_id,
      on_delete: relationshipFormData.on_delete as any,
      on_update: relationshipFormData.on_update as any,
    };

    const updatedTables = schema.tables.map((table) =>
      table.table_id === fromTable.table_id
        ? {
            ...table,
            relationships:
              table.relationships?.map((rel) =>
                rel.relationship_id === editingRelationship.relationship_id
                  ? updatedRelationship
                  : rel
              ) || [],
          }
        : table
    );

    const updatedSchema = {
      ...schema,
      tables: updatedTables,
    };

    onSchemaUpdate(updatedSchema);
    setEditingRelationship(null);
    setShowCreateRelationshipModal(false);
    setRelationshipFormData({
      name: "",
      type: "many-to-one",
      from_table_id: "",
      from_column_id: "",
      to_table_id: "",
      to_column_id: "",
      on_delete: "RESTRICT",
      on_update: "RESTRICT",
    });
  }, [editingRelationship, relationshipFormData, schema, onSchemaUpdate]);

  const handleDeleteRelationship = useCallback(
    (relationshipId: string) => {
      if (!confirm("Are you sure you want to delete this relationship?")) {
        return;
      }

      const updatedTables = schema.tables.map((table) => ({
        ...table,
        relationships:
          table.relationships?.filter(
            (rel) => rel.relationship_id !== relationshipId
          ) || [],
      }));

      const updatedSchema = {
        ...schema,
        tables: updatedTables,
      };

      onSchemaUpdate(updatedSchema);
    },
    [schema, onSchemaUpdate]
  );

  // Get all relationships from all tables
  const getAllRelationships = () => {
    const relationships: Array<{
      relationship: Relationship;
      fromTable: SchemaTable;
      toTable: SchemaTable;
      fromColumn: Column;
      toColumn: Column;
    }> = [];

    schema.tables.forEach((table) => {
      table.relationships?.forEach((rel) => {
        const toTable = schema.tables.find(
          (t) => t.table_id === rel.to_table_id
        );
        const fromColumn = table.columns.find(
          (c) => c.column_id === rel.from_column_id
        );
        const toColumn = toTable?.columns.find(
          (c) => c.column_id === rel.to_column_id
        );

        if (toTable && fromColumn && toColumn) {
          relationships.push({
            relationship: rel,
            fromTable: table,
            toTable,
            fromColumn,
            toColumn,
          });
        }
      });
    });

    return relationships;
  };

  // Get available columns for relationship dropdowns
  const getTableColumns = (tableId: string) => {
    const table = schema.tables.find((t) => t.table_id === tableId);
    return (
      table?.columns.map((col) => ({
        label: `${col.name} (${col.type})`,
        value: col.column_id,
      })) || []
    );
  };

  // Table columns for the main table
  const tableColumns = [
    {
      id: "name",
      header: "Table Name",
      cell: (item: SchemaTable) => (
        <Button
          variant="link"
          onClick={() => setSelectedTableId(item.table_id)}
        >
          {item.name}
        </Button>
      ),
    },
    {
      id: "description",
      header: "Description",
      cell: (item: SchemaTable) => item.description || "-",
    },
    {
      id: "columns",
      header: "Columns",
      cell: (item: SchemaTable) => (
        <Badge color="blue">{item.columns?.length || 0}</Badge>
      ),
    },
    {
      id: "relationships",
      header: "Relationships",
      cell: (item: SchemaTable) => (
        <Badge color="green">{item.relationships?.length || 0}</Badge>
      ),
    },
    {
      id: "actions",
      header: "Actions",
      cell: (item: SchemaTable) => (
        <ButtonDropdown
          variant="icon"
          ariaLabel="Table actions"
          items={[
            { text: "Edit Table", id: "edit" },
            { text: "Delete Table", id: "delete" },
          ]}
          onItemClick={(event) => {
            const action = event.detail.id;
            if (action === "edit") {
              setEditingTable(item);
              setTableFormData({
                name: item.name,
                description: item.description || "",
              });
              setShowEditTableModal(true);
            } else if (action === "delete") {
              handleDeleteTable(item.table_id);
            }
          }}
        />
      ),
    },
  ];

  // Column columns for the selected table
  const columnColumns = [
    {
      id: "name",
      header: "Column Name",
      cell: (item: Column) => (
        <Box>
          <strong>{item.name}</strong>
          {item.constraints.primary_key && <Badge color="red">PK</Badge>}
          {item.constraints.foreign_key && <Badge color="blue">FK</Badge>}
          {item.constraints.unique && <Badge color="green">UQ</Badge>}
        </Box>
      ),
    },
    {
      id: "type",
      header: "Data Type",
      cell: (item: Column) => <Badge>{item.type.toUpperCase()}</Badge>,
    },
    {
      id: "nullable",
      header: "Nullable",
      cell: (item: Column) => (item.nullable ? "Yes" : "No"),
    },
    {
      id: "default",
      header: "Default Value",
      cell: (item: Column) => item.default_value || "-",
    },
    {
      id: "description",
      header: "Description",
      cell: (item: Column) => item.description || "-",
    },
    {
      id: "actions",
      header: "Actions",
      cell: (item: Column) => (
        <ButtonDropdown
          variant="icon"
          ariaLabel="Column actions"
          items={[
            { text: "Edit Column", id: "edit" },
            { text: "Delete Column", id: "delete" },
          ]}
          onItemClick={(event) => {
            const action = event.detail.id;
            if (action === "edit") {
              setEditingColumn(item);
              setColumnFormData({
                name: item.name,
                type: item.type,
                description: item.description || "",
                nullable: item.nullable,
                primary_key: item.constraints.primary_key,
                unique: item.constraints.unique,
                foreign_key: item.constraints.foreign_key,
                default_value: item.default_value?.toString() || "",
              });
              setShowCreateColumnModal(true);
            } else if (action === "delete") {
              handleDeleteColumn(item.column_id);
            }
          }}
        />
      ),
    },
  ];

  return (
    <SpaceBetween direction="vertical" size="l">
      <Header
        variant="h2"
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button onClick={() => setShowCreateTableModal(true)}>
              Add Table
            </Button>
            <Button
              onClick={() => setShowCreateRelationshipModal(true)}
              disabled={schema.tables.length < 2}
            >
              Add Relationship
            </Button>
          </SpaceBetween>
        }
      >
        Form Builder
      </Header>

      {schema.tables.length === 0 ? (
        <Container>
          <Box textAlign="center" padding="xxl">
            <SpaceBetween direction="vertical" size="m">
              <Box variant="h3" color="text-body-secondary">
                No tables defined yet
              </Box>
              <Box color="text-body-secondary">
                Get started by creating your first table
              </Box>
              <Button
                variant="primary"
                onClick={() => setShowCreateTableModal(true)}
              >
                Create First Table
              </Button>
            </SpaceBetween>
          </Box>
        </Container>
      ) : (
        <SpaceBetween direction="vertical" size="l">
          {/* Top Panel - Table List */}
          <Container
            header={
              <Header
                variant="h3"
                counter={`(${schema.tables.length})`}
                actions={
                  <Input
                    type="search"
                    placeholder="Search tables..."
                    value={tableSearchTerm}
                    onChange={({ detail }) => setTableSearchTerm(detail.value)}
                  />
                }
              >
                Tables
              </Header>
            }
          >
            <div
              style={{
                maxHeight: "200px",
                overflowY: "auto",
                display: "flex",
                flexWrap: "wrap",
                gap: "12px",
              }}
            >
              {schema.tables
                .filter(
                  (table) =>
                    table.name
                      .toLowerCase()
                      .includes(tableSearchTerm.toLowerCase()) ||
                    (table.description &&
                      table.description
                        .toLowerCase()
                        .includes(tableSearchTerm.toLowerCase()))
                )
                .map((table) => (
                  <div
                    key={table.table_id}
                    style={{
                      backgroundColor:
                        selectedTableId === table.table_id
                          ? "#e3f2fd"
                          : "#f9f9f9",
                      border:
                        selectedTableId === table.table_id
                          ? "2px solid #1976d2"
                          : "1px solid #e0e0e0",
                      borderRadius: "6px",
                      padding: "8px 12px",
                      minWidth: "200px",
                      flex: "1 1 auto",
                      cursor: "pointer",
                    }}
                    onClick={() => setSelectedTableId(table.table_id)}
                  >
                    <SpaceBetween direction="vertical" size="xs">
                      <Box>
                        <strong>{table.name}</strong>
                        &nbsp;(
                        {table.description && (
                          <Box variant="small" color="text-body-secondary">
                            {table.description}
                          </Box>
                        )}
                        )
                      </Box>
                      <SpaceBetween
                        direction="horizontal"
                        size="xs"
                        alignItems="center"
                      >
                        <Badge color="blue">
                          {table.columns?.length || 0} columns
                        </Badge>
                        <Badge color="green">
                          {table.relationships?.length || 0} relationships
                        </Badge>
                        <ButtonDropdown
                          variant="icon"
                          ariaLabel={`Actions for table ${table.name}`}
                          items={[
                            { text: "Edit Table", id: "edit" },
                            { text: "Delete Table", id: "delete" },
                          ]}
                          expandToViewport
                          onItemClick={(event) => {
                            event.stopPropagation(); // Prevent card selection when clicking dropdown
                            const action = event.detail.id;
                            if (action === "edit") {
                              setEditingTable(table);
                              setTableFormData({
                                name: table.name,
                                description: table.description || "",
                              });
                              setShowEditTableModal(true);
                            } else if (action === "delete") {
                              handleDeleteTable(table.table_id);
                            }
                          }}
                        />
                      </SpaceBetween>
                    </SpaceBetween>
                  </div>
                ))}
            </div>
          </Container>

          {/* Bottom Panel - Table Details */}
          <Container>
            {selectedTable ? (
              <Tabs
                tabs={[
                  {
                    label: `Columns (${selectedTable.columns.length})`,
                    id: "columns",
                    content: (
                      <Table
                        columnDefinitions={columnColumns}
                        items={selectedTable.columns}
                        loadingText="Loading columns..."
                        loading={loading}
                        wrapLines
                        stripedRows
                        variant="container"
                        empty={
                          <Box textAlign="center" color="inherit">
                            <b>No columns</b>
                            <Box
                              padding={{ bottom: "s" }}
                              variant="p"
                              color="inherit"
                            >
                              No columns defined for this table.
                            </Box>
                            <Button
                              onClick={() => setShowCreateColumnModal(true)}
                            >
                              Add First Column
                            </Button>
                          </Box>
                        }
                        header={
                          <Header
                            variant="h3"
                            description={selectedTable.description}
                            actions={
                              <SpaceBetween direction="horizontal" size="xs">
                                <Button
                                  onClick={() => setShowCreateColumnModal(true)}
                                >
                                  Add Column
                                </Button>
                                <Button
                                  onClick={() => {
                                    setRelationshipFormData({
                                      ...relationshipFormData,
                                      from_table_id: selectedTable.table_id,
                                    });
                                    setShowCreateRelationshipModal(true);
                                  }}
                                  disabled={schema.tables.length < 2}
                                >
                                  Add Relationship
                                </Button>
                              </SpaceBetween>
                            }
                          >
                            {selectedTable.name}
                          </Header>
                        }
                        contentDensity="compact"
                      />
                    ),
                  },
                  {
                    label: `Relationships (${
                      selectedTable.relationships?.length || 0
                    })`,
                    id: "table-relationships",
                    content: (
                      <Table
                        columnDefinitions={[
                          {
                            id: "from-col",
                            header: "From Column",
                            cell: (rel: Relationship) => {
                              const fromColumn = selectedTable.columns.find(
                                (c) => c.column_id === rel.from_column_id
                              );
                              return fromColumn
                                ? `${fromColumn.name} (${fromColumn.type})`
                                : "Unknown";
                            },
                          },
                          {
                            id: "rel-type",
                            header: "Type",
                            cell: (rel: Relationship) => (
                              <Badge color="blue">
                                {rel.type.replace("-", ":")}
                              </Badge>
                            ),
                          },
                          {
                            id: "to-table-col",
                            header: "To Table.Column",
                            cell: (rel: Relationship) => {
                              const toTable = schema.tables.find(
                                (t) => t.table_id === rel.to_table_id
                              );
                              const toColumn = toTable?.columns.find(
                                (c) => c.column_id === rel.to_column_id
                              );
                              return toTable && toColumn
                                ? `${toTable.name}.${toColumn.name}`
                                : "Unknown";
                            },
                          },
                          {
                            id: "constraints",
                            header: "Actions",
                            cell: (rel: Relationship) => (
                              <Box>
                                <div>Delete: {rel.on_delete || "RESTRICT"}</div>
                                <div>Update: {rel.on_update || "RESTRICT"}</div>
                              </Box>
                            ),
                          },
                          {
                            id: "actions",
                            header: "",
                            cell: (rel: Relationship) => (
                              <ButtonDropdown
                                variant="icon"
                                ariaLabel="Relationship actions"
                                items={[
                                  { text: "Edit Relationship", id: "edit" },
                                  { text: "Delete Relationship", id: "delete" },
                                ]}
                                onItemClick={(event) => {
                                  const action = event.detail.id;
                                  if (action === "edit") {
                                    setEditingRelationship(rel);
                                    setRelationshipFormData({
                                      name: rel.name || "",
                                      type: rel.type,
                                      from_table_id: selectedTable.table_id,
                                      from_column_id: rel.from_column_id,
                                      to_table_id: rel.to_table_id,
                                      to_column_id: rel.to_column_id,
                                      on_delete: rel.on_delete || "RESTRICT",
                                      on_update: rel.on_update || "RESTRICT",
                                    });
                                    setShowCreateRelationshipModal(true);
                                  } else if (action === "delete") {
                                    handleDeleteRelationship(
                                      rel.relationship_id
                                    );
                                  }
                                }}
                              />
                            ),
                          },
                        ]}
                        items={selectedTable.relationships || []}
                        loadingText="Loading relationships..."
                        loading={loading}
                        empty={
                          <Box textAlign="center" color="inherit">
                            <b>No relationships</b>
                            <Box
                              padding={{ bottom: "s" }}
                              variant="p"
                              color="inherit"
                            >
                              No relationships defined for this table.
                            </Box>
                            <Button
                              onClick={() => {
                                setRelationshipFormData({
                                  ...relationshipFormData,
                                  from_table_id: selectedTable.table_id,
                                });
                                setShowCreateRelationshipModal(true);
                              }}
                              disabled={schema.tables.length < 2}
                            >
                              Create First Relationship
                            </Button>
                          </Box>
                        }
                        header={
                          <Header variant="h3">
                            Relationships from {selectedTable.name}
                          </Header>
                        }
                      />
                    ),
                  },
                  {
                    label: `All Schema Relationships (${
                      getAllRelationships().length
                    })`,
                    id: "all-relationships",
                    content: (
                      <Table
                        columnDefinitions={[
                          {
                            id: "from",
                            header: "From",
                            cell: (item: any) => (
                              <Box>
                                <strong>{item.fromTable.name}</strong>
                                <br />
                                <small>
                                  {item.fromColumn.name} ({item.fromColumn.type}
                                  )
                                </small>
                              </Box>
                            ),
                          },
                          {
                            id: "type",
                            header: "Type",
                            cell: (item: any) => (
                              <Badge color="blue">
                                {item.relationship.type.replace("-", ":")}
                              </Badge>
                            ),
                          },
                          {
                            id: "to",
                            header: "To",
                            cell: (item: any) => (
                              <Box>
                                <strong>{item.toTable.name}</strong>
                                <br />
                                <small>
                                  {item.toColumn.name} ({item.toColumn.type})
                                </small>
                              </Box>
                            ),
                          },
                          {
                            id: "actions",
                            header: "",
                            cell: (item: any) => (
                              <ButtonDropdown
                                variant="icon"
                                ariaLabel="Relationship actions"
                                items={[
                                  { text: "Edit Relationship", id: "edit" },
                                  { text: "Delete Relationship", id: "delete" },
                                ]}
                                onItemClick={(event) => {
                                  const action = event.detail.id;
                                  if (action === "edit") {
                                    setEditingRelationship(item.relationship);
                                    setRelationshipFormData({
                                      name: item.relationship.name || "",
                                      type: item.relationship.type,
                                      from_table_id: item.fromTable.table_id,
                                      from_column_id:
                                        item.relationship.from_column_id,
                                      to_table_id:
                                        item.relationship.to_table_id,
                                      to_column_id:
                                        item.relationship.to_column_id,
                                      on_delete:
                                        item.relationship.on_delete ||
                                        "RESTRICT",
                                      on_update:
                                        item.relationship.on_update ||
                                        "RESTRICT",
                                    });
                                    setShowCreateRelationshipModal(true);
                                  } else if (action === "delete") {
                                    handleDeleteRelationship(
                                      item.relationship.relationship_id
                                    );
                                  }
                                }}
                              />
                            ),
                          },
                        ]}
                        items={getAllRelationships()}
                        loadingText="Loading relationships..."
                        loading={loading}
                        empty={
                          <Box textAlign="center" color="inherit">
                            <b>No relationships</b>
                            <Box
                              padding={{ bottom: "s" }}
                              variant="p"
                              color="inherit"
                            >
                              No relationships defined in the schema.
                            </Box>
                          </Box>
                        }
                        header={
                          <Header variant="h3">All Schema Relationships</Header>
                        }
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <Box textAlign="center" padding="xxl">
                <SpaceBetween direction="vertical" size="m">
                  <Box variant="h3" color="text-body-secondary">
                    Select a table to view details
                  </Box>
                  <Box color="text-body-secondary">
                    Click on a table name from the list to see its columns and
                    relationships
                  </Box>
                </SpaceBetween>
              </Box>
            )}
          </Container>
        </SpaceBetween>
      )}

      {/* Create Table Modal */}
      <Modal
        onDismiss={() => {
          setShowCreateTableModal(false);
          setTableFormData({ name: "", description: "" });
        }}
        visible={showCreateTableModal}
        closeAriaLabel="Close modal"
        size="medium"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => {
                  setShowCreateTableModal(false);
                  setTableFormData({ name: "", description: "" });
                }}
              >
                Cancel
              </Button>
              <Button variant="primary" onClick={handleCreateTable}>
                Create Table
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Create New Table"
      >
        <Form>
          <SpaceBetween direction="vertical" size="l">
            <FormField label="Table Name" constraintText="Required">
              <Input
                value={tableFormData.name}
                onChange={({ detail }) =>
                  setTableFormData({ ...tableFormData, name: detail.value })
                }
                placeholder="Enter table name"
              />
            </FormField>

            <FormField label="Description" constraintText="Optional">
              <Textarea
                value={tableFormData.description}
                onChange={({ detail }) =>
                  setTableFormData({
                    ...tableFormData,
                    description: detail.value,
                  })
                }
                placeholder="Describe the purpose of this table"
                rows={3}
              />
            </FormField>
          </SpaceBetween>
        </Form>
      </Modal>

      {/* Edit Table Modal */}
      <Modal
        onDismiss={() => {
          setShowEditTableModal(false);
          setEditingTable(null);
          setTableFormData({ name: "", description: "" });
        }}
        visible={showEditTableModal}
        closeAriaLabel="Close modal"
        size="medium"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => {
                  setShowEditTableModal(false);
                  setEditingTable(null);
                  setTableFormData({ name: "", description: "" });
                }}
              >
                Cancel
              </Button>
              <Button variant="primary" onClick={handleEditTable}>
                Save Changes
              </Button>
            </SpaceBetween>
          </Box>
        }
        header={`Edit Table: ${editingTable?.name}`}
      >
        <Form>
          <SpaceBetween direction="vertical" size="l">
            <FormField label="Table Name" constraintText="Required">
              <Input
                value={tableFormData.name}
                onChange={({ detail }) =>
                  setTableFormData({ ...tableFormData, name: detail.value })
                }
                placeholder="Enter table name"
              />
            </FormField>

            <FormField label="Description" constraintText="Optional">
              <Textarea
                value={tableFormData.description}
                onChange={({ detail }) =>
                  setTableFormData({
                    ...tableFormData,
                    description: detail.value,
                  })
                }
                placeholder="Describe the purpose of this table"
                rows={3}
              />
            </FormField>
          </SpaceBetween>
        </Form>
      </Modal>

      {/* Create Column Modal */}
      <Modal
        onDismiss={() => {
          setShowCreateColumnModal(false);
          setEditingColumn(null);
          setColumnFormData({
            name: "",
            type: "string",
            description: "",
            nullable: true,
            primary_key: false,
            unique: false,
            foreign_key: false,
            default_value: "",
          });
        }}
        visible={showCreateColumnModal}
        closeAriaLabel="Close modal"
        size="large"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => {
                  setShowCreateColumnModal(false);
                  setEditingColumn(null);
                  setColumnFormData({
                    name: "",
                    type: "string",
                    description: "",
                    nullable: true,
                    primary_key: false,
                    unique: false,
                    foreign_key: false,
                    default_value: "",
                  });
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={editingColumn ? handleEditColumn : handleCreateColumn}
              >
                {editingColumn ? "Save Changes" : "Create Column"}
              </Button>
            </SpaceBetween>
          </Box>
        }
        header={
          editingColumn
            ? `Edit Column: ${editingColumn.name}`
            : `Add Column to ${selectedTable?.name}`
        }
      >
        <Form>
          <SpaceBetween direction="vertical" size="l">
            <FormField label="Column Name" constraintText="Required">
              <Input
                value={columnFormData.name}
                onChange={({ detail }) =>
                  setColumnFormData({ ...columnFormData, name: detail.value })
                }
                placeholder="Enter column name"
              />
            </FormField>

            <FormField label="Data Type" constraintText="Required">
              <Select
                selectedOption={
                  columnTypeOptions.find(
                    (opt) => opt.value === columnFormData.type
                  ) || null
                }
                onChange={({ detail }) =>
                  setColumnFormData({
                    ...columnFormData,
                    type: detail.selectedOption.value as ColumnType,
                  })
                }
                options={columnTypeOptions}
              />
            </FormField>

            <FormField label="Description" constraintText="Optional">
              <Textarea
                value={columnFormData.description}
                onChange={({ detail }) =>
                  setColumnFormData({
                    ...columnFormData,
                    description: detail.value,
                  })
                }
                placeholder="Describe this column"
                rows={2}
              />
            </FormField>

            <FormField label="Default Value" constraintText="Optional">
              <Input
                value={columnFormData.default_value}
                onChange={({ detail }) =>
                  setColumnFormData({
                    ...columnFormData,
                    default_value: detail.value,
                  })
                }
                placeholder="Enter default value"
              />
            </FormField>

            <FormField label="Constraints">
              <SpaceBetween direction="vertical" size="s">
                <Checkbox
                  checked={columnFormData.nullable}
                  onChange={({ detail }) =>
                    setColumnFormData({
                      ...columnFormData,
                      nullable: detail.checked,
                    })
                  }
                >
                  Nullable (allows NULL values)
                </Checkbox>

                <Checkbox
                  checked={columnFormData.primary_key}
                  onChange={({ detail }) =>
                    setColumnFormData({
                      ...columnFormData,
                      primary_key: detail.checked,
                    })
                  }
                >
                  Primary Key
                </Checkbox>

                <Checkbox
                  checked={columnFormData.unique}
                  onChange={({ detail }) =>
                    setColumnFormData({
                      ...columnFormData,
                      unique: detail.checked,
                    })
                  }
                >
                  Unique constraint
                </Checkbox>

                <Checkbox
                  checked={columnFormData.foreign_key}
                  onChange={({ detail }) =>
                    setColumnFormData({
                      ...columnFormData,
                      foreign_key: detail.checked,
                    })
                  }
                >
                  Foreign Key (create relationship separately)
                </Checkbox>
              </SpaceBetween>
            </FormField>
          </SpaceBetween>
        </Form>
      </Modal>

      {/* Create Relationship Modal */}
      <Modal
        onDismiss={() => {
          setShowCreateRelationshipModal(false);
          setRelationshipFormData({
            name: "",
            type: "many-to-one",
            from_table_id: "",
            from_column_id: "",
            to_table_id: "",
            to_column_id: "",
            on_delete: "RESTRICT",
            on_update: "RESTRICT",
          });
        }}
        visible={showCreateRelationshipModal}
        closeAriaLabel="Close modal"
        size="large"
        footer={
          <Box float="right">
            <SpaceBetween direction="horizontal" size="xs">
              <Button
                variant="link"
                onClick={() => {
                  setShowCreateRelationshipModal(false);
                  setRelationshipFormData({
                    name: "",
                    type: "many-to-one",
                    from_table_id: "",
                    from_column_id: "",
                    to_table_id: "",
                    to_column_id: "",
                    on_delete: "RESTRICT",
                    on_update: "RESTRICT",
                  });
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={
                  editingRelationship
                    ? handleEditRelationship
                    : handleCreateRelationship
                }
              >
                {editingRelationship ? "Save Changes" : "Create Relationship"}
              </Button>
            </SpaceBetween>
          </Box>
        }
        header="Create Table Relationship"
      >
        <Form>
          <SpaceBetween direction="vertical" size="l">
            <Alert type="info">
              Relationships define how tables are connected. Choose the source
              table/column and target table/column to create the relationship.
            </Alert>

            <FormField label="Relationship Name" constraintText="Optional">
              <Input
                value={relationshipFormData.name}
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    name: detail.value,
                  })
                }
                placeholder="Optional relationship name"
              />
            </FormField>

            <FormField label="Relationship Type" constraintText="Required">
              <Select
                selectedOption={
                  relationshipTypeOptions.find(
                    (opt) => opt.value === relationshipFormData.type
                  ) || null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    type: detail.selectedOption.value as RelationshipType,
                  })
                }
                options={relationshipTypeOptions}
              />
            </FormField>

            <FormField label="Source Table" constraintText="Required">
              <Select
                selectedOption={
                  schema.tables.find(
                    (t) => t.table_id === relationshipFormData.from_table_id
                  )
                    ? {
                        label: schema.tables.find(
                          (t) =>
                            t.table_id === relationshipFormData.from_table_id
                        )!.name,
                        value: relationshipFormData.from_table_id,
                      }
                    : null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    from_table_id: detail.selectedOption.value || "",
                    from_column_id: "", // Reset column when table changes
                  })
                }
                options={schema.tables.map((table) => ({
                  label: table.name,
                  value: table.table_id,
                }))}
              />
            </FormField>

            <FormField label="Source Column" constraintText="Required">
              <Select
                selectedOption={
                  relationshipFormData.from_column_id
                    ? {
                        label:
                          getTableColumns(
                            relationshipFormData.from_table_id
                          ).find(
                            (col) =>
                              col.value === relationshipFormData.from_column_id
                          )?.label || "",
                        value: relationshipFormData.from_column_id,
                      }
                    : null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    from_column_id: detail.selectedOption.value || "",
                  })
                }
                options={getTableColumns(relationshipFormData.from_table_id)}
                disabled={!relationshipFormData.from_table_id}
                placeholder="Select source table first"
              />
            </FormField>

            <FormField label="Target Table" constraintText="Required">
              <Select
                selectedOption={
                  schema.tables.find(
                    (t) => t.table_id === relationshipFormData.to_table_id
                  )
                    ? {
                        label: schema.tables.find(
                          (t) => t.table_id === relationshipFormData.to_table_id
                        )!.name,
                        value: relationshipFormData.to_table_id,
                      }
                    : null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    to_table_id: detail.selectedOption.value || "",
                    to_column_id: "", // Reset column when table changes
                  })
                }
                options={schema.tables
                  .filter(
                    (table) =>
                      table.table_id !== relationshipFormData.from_table_id
                  )
                  .map((table) => ({
                    label: table.name,
                    value: table.table_id,
                  }))}
              />
            </FormField>

            <FormField label="Target Column" constraintText="Required">
              <Select
                selectedOption={
                  relationshipFormData.to_column_id
                    ? {
                        label:
                          getTableColumns(
                            relationshipFormData.to_table_id
                          ).find(
                            (col) =>
                              col.value === relationshipFormData.to_column_id
                          )?.label || "",
                        value: relationshipFormData.to_column_id,
                      }
                    : null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    to_column_id: detail.selectedOption.value || "",
                  })
                }
                options={getTableColumns(relationshipFormData.to_table_id)}
                disabled={!relationshipFormData.to_table_id}
                placeholder="Select target table first"
              />
            </FormField>

            <FormField label="On Delete Action" constraintText="Required">
              <Select
                selectedOption={
                  constraintActionOptions.find(
                    (opt) => opt.value === relationshipFormData.on_delete
                  ) || null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    on_delete: detail.selectedOption.value || "RESTRICT",
                  })
                }
                options={constraintActionOptions}
              />
            </FormField>

            <FormField label="On Update Action" constraintText="Required">
              <Select
                selectedOption={
                  constraintActionOptions.find(
                    (opt) => opt.value === relationshipFormData.on_update
                  ) || null
                }
                onChange={({ detail }) =>
                  setRelationshipFormData({
                    ...relationshipFormData,
                    on_update: detail.selectedOption.value || "RESTRICT",
                  })
                }
                options={constraintActionOptions}
              />
            </FormField>
          </SpaceBetween>
        </Form>
      </Modal>
    </SpaceBetween>
  );
};

export default FormBuilder;
