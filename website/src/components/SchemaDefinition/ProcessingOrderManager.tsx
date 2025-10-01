import {
  Alert,
  Box,
  Button,
  Header,
  SpaceBetween,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { Schema, Table } from "../../types/schema";

interface ProcessingOrderManagerProps {
  schema: Schema;
  onProcessingOrderUpdate: (processingOrder: string[]) => void;
}

const ProcessingOrderManager: React.FC<ProcessingOrderManagerProps> = ({
  schema,
  onProcessingOrderUpdate,
}) => {
  const [orderedTables, setOrderedTables] = useState<Table[]>([]);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

  useEffect(() => {
    // Initialize ordered tables based on current processing order or table order
    if (schema.processing_order && schema.processing_order.length > 0) {
      const ordered = schema.processing_order
        .map((tableId) => schema.tables.find((t) => t.table_id === tableId))
        .filter(Boolean) as Table[];

      // Add any tables not in processing order to the end
      const missingTables = schema.tables.filter(
        (table) => !schema.processing_order?.includes(table.table_id)
      );

      setOrderedTables([...ordered, ...missingTables]);
    } else {
      setOrderedTables([...schema.tables]);
    }
  }, [schema]);

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();

    if (draggedIndex === null || draggedIndex === dropIndex) return;

    const newOrderedTables = [...orderedTables];
    const draggedTable = newOrderedTables[draggedIndex];

    // Remove dragged table from its current position
    newOrderedTables.splice(draggedIndex, 1);

    // Insert at new position
    const insertIndex = draggedIndex < dropIndex ? dropIndex - 1 : dropIndex;
    newOrderedTables.splice(insertIndex, 0, draggedTable);

    setOrderedTables(newOrderedTables);

    // Update processing order
    const newProcessingOrder = newOrderedTables.map((table) => table.table_id);
    onProcessingOrderUpdate(newProcessingOrder);
  };

  const moveUp = (index: number) => {
    if (index <= 0) return;

    const newOrderedTables = [...orderedTables];
    [newOrderedTables[index - 1], newOrderedTables[index]] = [
      newOrderedTables[index],
      newOrderedTables[index - 1],
    ];

    setOrderedTables(newOrderedTables);
    const newProcessingOrder = newOrderedTables.map((table) => table.table_id);
    onProcessingOrderUpdate(newProcessingOrder);
  };

  const moveDown = (index: number) => {
    if (index >= orderedTables.length - 1) return;

    const newOrderedTables = [...orderedTables];
    [newOrderedTables[index], newOrderedTables[index + 1]] = [
      newOrderedTables[index + 1],
      newOrderedTables[index],
    ];

    setOrderedTables(newOrderedTables);
    const newProcessingOrder = newOrderedTables.map((table) => table.table_id);
    onProcessingOrderUpdate(newProcessingOrder);
  };

  const resetToAlphabetical = () => {
    const sorted = [...schema.tables].sort((a, b) =>
      a.name.localeCompare(b.name)
    );
    setOrderedTables(sorted);
    const newProcessingOrder = sorted.map((table) => table.table_id);
    onProcessingOrderUpdate(newProcessingOrder);
  };

  const resetToAutoDependency = () => {
    // Simple dependency-based sorting
    const visited = new Set<string>();
    const result: Table[] = [];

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

      result.push(table);
    };

    // Visit all tables
    schema.tables.forEach((table) => {
      visitTable(table.table_id);
    });

    setOrderedTables(result);
    const newProcessingOrder = result.map((table) => table.table_id);
    onProcessingOrderUpdate(newProcessingOrder);
  };

  if (!schema.tables || schema.tables.length === 0) {
    return (
      <Alert type="warning">
        No tables available. Add tables in the Visual Builder first.
      </Alert>
    );
  }

  return (
    <SpaceBetween direction="vertical" size="m">
      <Header
        variant="h3"
        actions={
          <SpaceBetween direction="horizontal" size="xs">
            <Button onClick={resetToAlphabetical}>Sort A-Z</Button>
            <Button onClick={resetToAutoDependency}>
              Auto-Dependency Order
            </Button>
          </SpaceBetween>
        }
      >
        Processing Order ({orderedTables.length} tables)
      </Header>

      <Alert type="info">
        Drag and drop tables to reorder them, or use the arrow buttons. Tables
        will be processed in this order during ETL execution.
      </Alert>

      <div
        style={{
          border: "1px solid #ddd",
          borderRadius: "8px",
          padding: "16px",
          backgroundColor: "#fafafa",
        }}
      >
        {orderedTables.map((table, index) => {
          const dependencyCount = table.relationships?.length || 0;
          const isDragging = draggedIndex === index;

          return (
            <div
              key={table.table_id}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragEnd={handleDragEnd}
              onDragOver={handleDragOver}
              onDrop={(e) => handleDrop(e, index)}
              style={{
                display: "flex",
                alignItems: "center",
                padding: "12px",
                margin: "4px 0",
                backgroundColor: isDragging ? "#e3f2fd" : "white",
                border: isDragging ? "2px dashed #1976d2" : "1px solid #ddd",
                borderRadius: "6px",
                cursor: "move",
                opacity: isDragging ? 0.7 : 1,
                transition: "all 0.2s ease",
              }}
            >
              {/* Order number */}
              <div
                style={{
                  minWidth: "40px",
                  textAlign: "center",
                  backgroundColor: "#1976d2",
                  color: "white",
                  borderRadius: "50%",
                  width: "32px",
                  height: "32px",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: "14px",
                  fontWeight: "bold",
                }}
              >
                {index + 1}
              </div>

              {/* Table info */}
              <div style={{ flex: 1, marginLeft: "16px" }}>
                <SpaceBetween direction="horizontal" size="s">
                  <Box variant="h4">{table.name}</Box>
                  <Box variant="small" color="text-body-secondary">
                    {table.columns?.length || 0} columns
                  </Box>
                  {dependencyCount > 0 && (
                    <Box variant="small" color="text-body-secondary">
                      {dependencyCount} dependencies
                    </Box>
                  )}
                </SpaceBetween>
                {table.description && (
                  <Box variant="small" color="text-body-secondary">
                    {table.description}
                  </Box>
                )}
              </div>

              {/* Move buttons */}
              <SpaceBetween direction="horizontal" size="xs">
                <Button
                  variant="icon"
                  iconName="angle-up"
                  onClick={() => moveUp(index)}
                  disabled={index === 0}
                  ariaLabel="Move up"
                />
                <Button
                  variant="icon"
                  iconName="angle-down"
                  onClick={() => moveDown(index)}
                  disabled={index === orderedTables.length - 1}
                  ariaLabel="Move down"
                />
              </SpaceBetween>
            </div>
          );
        })}
      </div>

      <Alert type="success">
        Processing order has been configured with {orderedTables.length} tables.
      </Alert>
    </SpaceBetween>
  );
};

export default ProcessingOrderManager;
