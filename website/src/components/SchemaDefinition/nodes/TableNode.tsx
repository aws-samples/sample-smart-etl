import {
  Badge,
  Box,
  Button,
  ButtonDropdown,
  SpaceBetween,
} from "@cloudscape-design/components";
import React from "react";
import { Handle, Position } from "reactflow";
import { Column, VisualTable } from "../../../types/schema";

interface TableNodeProps {
  data: {
    table: VisualTable;
    onEdit: (table: VisualTable) => void;
    onDelete: (tableId: string) => void;
    onAddColumn: (tableId: string) => void;
    onEditColumn: (tableId: string, column: Column) => void;
    onDeleteColumn: (tableId: string, columnId: string) => void;
    selected?: boolean;
    compactView?: boolean;
  };
}

const TableNode: React.FC<TableNodeProps> = ({ data }) => {
  const {
    table,
    onEdit,
    onDelete,
    onAddColumn,
    onEditColumn,
    onDeleteColumn,
    selected,
    compactView,
  } = data;

  const getColumnIcon = (column: Column) => {
    if (column.constraints.primary_key) return "🔑";
    if (column.constraints.foreign_key) return "🔗";
    if (column.constraints.unique) return "⭐";
    return "";
  };

  const getColumnTypeColor = (type: string) => {
    switch (type) {
      case "string":
      case "varchar":
      case "text":
        return "blue";
      case "integer":
      case "int":
      case "bigint":
        return "green";
      case "boolean":
        return "red";
      case "date":
      case "datetime":
        return "severity-medium";
      default:
        return "grey";
    }
  };

  // Compact view for large schemas
  if (compactView) {
    const primaryKeys =
      table.columns?.filter((col) => col.constraints.primary_key).length || 0;
    const foreignKeys =
      table.columns?.filter((col) => col.constraints.foreign_key).length || 0;
    const relationshipCount = table.relationships?.length || 0;

    return (
      <div
        style={{
          background: selected ? "#e3f2fd" : "white",
          border: selected ? "2px solid #1976d2" : "2px solid #ddd",
          borderRadius: "8px",
          minWidth: "140px",
          maxWidth: "180px",
          boxShadow: "0 2px 4px rgba(0,0,0,0.1)",
          cursor: "pointer",
        }}
        onDoubleClick={() => onEdit(table)}
      >
        {/* Connection handles for relationships */}
        {table.columns?.map((column) => (
          <React.Fragment key={column.column_id}>
            <Handle
              type="source"
              position={Position.Right}
              id={column.column_id}
              style={{
                right: -6,
                width: 8,
                height: 8,
                background: column.constraints.foreign_key
                  ? "#ff6b6b"
                  : "#4dabf7",
              }}
            />
            <Handle
              type="target"
              position={Position.Left}
              id={column.column_id}
              style={{
                left: -6,
                width: 8,
                height: 8,
                background: column.constraints.primary_key
                  ? "#51cf66"
                  : "#4dabf7",
              }}
            />
          </React.Fragment>
        ))}

        <div style={{ padding: "8px", textAlign: "center" }}>
          <div style={{ marginBottom: "4px" }}>
            <Box variant="h5">{table.name}</Box>
          </div>
          <SpaceBetween direction="horizontal" size="xs" alignItems="center">
            {primaryKeys > 0 && <Badge color="green">🔑 {primaryKeys}</Badge>}
            {foreignKeys > 0 && <Badge color="red">🔗 {foreignKeys}</Badge>}
            {relationshipCount > 0 && (
              <Badge color="blue">⮌ {relationshipCount}</Badge>
            )}
          </SpaceBetween>
          <div style={{ marginTop: "4px" }}>
            <Box variant="small" color="text-body-secondary">
              {table.columns?.length || 0} columns
            </Box>
          </div>
        </div>
      </div>
    );
  }

  // Full detailed view
  return (
    <div
      style={{
        background: selected ? "#e3f2fd" : "white",
        border: selected ? "2px solid #1976d2" : "2px solid #ddd",
        borderRadius: "8px",
        minWidth: "250px",
        maxWidth: "350px",
        boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
      }}
    >
      {/* Table Header */}
      <div
        style={{
          background: selected ? "#1976d2" : "#f5f5f5",
          color: selected ? "white" : "black",
          padding: "12px",
          borderRadius: "6px 6px 0 0",
          borderBottom: "1px solid #ddd",
        }}
      >
        <SpaceBetween direction="horizontal" size="xs">
          <Box variant="h4">{table.name}</Box>
          <ButtonDropdown
            variant="inline-icon"
            ariaLabel="Table actions"
            items={[
              {
                text: "Edit Table",
                id: "edit",
              },
              {
                text: "Add Column",
                id: "add-column",
              },
              {
                text: "Delete Table",
                id: "delete",
              },
            ]}
            onItemClick={(event) => {
              const action = event.detail.id;
              switch (action) {
                case "edit":
                  onEdit(table);
                  break;
                case "add-column":
                  onAddColumn(table.table_id);
                  break;
                case "delete":
                  onDelete(table.table_id);
                  break;
              }
            }}
          />
        </SpaceBetween>
        {table.description && (
          <Box variant="small" color="text-body-secondary">
            {table.description}
          </Box>
        )}
      </div>

      {/* Columns */}
      <div style={{ padding: "8px 8px 0 8px" }}>
        {table.columns && table.columns.length > 0 ? (
          <div
            style={{
              border: "1px solid #e1e5e9",
              borderRadius: "4px",
              backgroundColor: "#fafbfc",
              position: "relative",
            }}
            className="table-columns-container"
          >
            {table.columns.map((column, index) => (
              <div
                key={column.column_id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  padding: "4px 6px",
                  borderBottom:
                    index < table.columns.length - 1
                      ? "1px solid #e8e8e8"
                      : "none",
                  fontSize: "12px",
                  position: "relative",
                  backgroundColor: "white",
                  margin: "1px",
                  borderRadius: "2px",
                  minHeight: "28px",
                  transition: "background-color 0.2s ease",
                }}
                onDoubleClick={() => onEditColumn(table.table_id, column)}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = "#f0f8ff";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = "white";
                }}
              >
                {/* Connection handles for relationships */}
                <Handle
                  type="source"
                  position={Position.Right}
                  id={column.column_id}
                  style={{
                    right: -8,
                    width: 12,
                    height: 12,
                    background: column.constraints.foreign_key
                      ? "#ff6b6b"
                      : "#4dabf7",
                  }}
                />
                <Handle
                  type="target"
                  position={Position.Left}
                  id={column.column_id}
                  style={{
                    left: -8,
                    width: 12,
                    height: 12,
                    background: column.constraints.primary_key
                      ? "#51cf66"
                      : "#4dabf7",
                  }}
                />

                <div
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  <span style={{ fontSize: "14px" }}>
                    {getColumnIcon(column)}
                  </span>
                  <span
                    style={{
                      fontWeight: column.constraints.primary_key
                        ? "bold"
                        : "normal",
                    }}
                  >
                    {column.name}
                  </span>
                  <Badge color={getColumnTypeColor(column.type)}>
                    {column.display_type || column.type}
                  </Badge>
                  {!column.nullable && <Badge color="red">NOT NULL</Badge>}
                  {column.constraints.unique && (
                    <Badge color="severity-high">UNIQUE</Badge>
                  )}
                </div>

                <Button
                  variant="inline-icon"
                  iconName="close"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteColumn(table.table_id, column.column_id);
                  }}
                  ariaLabel={`Delete column ${column.name}`}
                />
              </div>
            ))}
          </div>
        ) : (
          <div
            style={{
              textAlign: "center",
              color: "#666",
              padding: "20px",
            }}
          >
            No columns defined
            <br />
            <Button variant="link" onClick={() => onAddColumn(table.table_id)}>
              Add first column
            </Button>
          </div>
        )}
      </div>

      {/* Add Column Button */}
      {table.columns && table.columns.length > 0 && (
        <div style={{ padding: "8px", borderTop: "1px solid #eee" }}>
          <Button
            variant="normal"
            onClick={() => onAddColumn(table.table_id)}
            fullWidth
          >
            + Add Column
          </Button>
        </div>
      )}
    </div>
  );
};

export default TableNode;
