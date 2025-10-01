import {
  Box,
  Button,
  Input,
  Modal,
  SpaceBetween,
  StatusIndicator,
  Toggle,
} from "@cloudscape-design/components";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Background,
  Connection,
  Controls,
  Edge,
  EdgeTypes,
  MiniMap,
  Node,
  NodeTypes,
  Panel,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from "reactflow";
import "reactflow/dist/style.css";
import { Schema, VisualTable } from "../../types/schema";
import RelationshipEdgeComponent from "./edges/RelationshipEdge";
import CreateRelationshipModal from "./modals/CreateRelationshipModal";
import CreateTableModal from "./modals/CreateTableModal";
import EditColumnModal from "./modals/EditColumnModal";
import ImportTableFromCSVModal from "./modals/ImportTableFromCSVModal";
import TableNodeComponent from "./nodes/TableNode";
import { normalizeColumnType } from "./utils/columnTypeNormalizer";
import { ensureTableHasPrimaryKey } from "./utils/schemaImporter";
import { useSchemaLayoutEngine } from "./utils/schemaLayoutEngine";

const nodeTypes: NodeTypes = {
  tableNode: TableNodeComponent,
};

const edgeTypes: EdgeTypes = {
  relationshipEdge: RelationshipEdgeComponent,
};

interface VisualBuilderProps {
  schema: Schema;
  onSchemaUpdate: (schema: Schema) => void;
  loading?: boolean;
}

const VisualBuilder: React.FC<VisualBuilderProps> = ({
  schema,
  onSchemaUpdate,
  loading = false,
}) => {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedTable, setSelectedTable] = useState<VisualTable | null>(null);
  const [connectionInProgress, setConnectionInProgress] = useState(false);

  // View state for large schema handling
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [compactView, setCompactView] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [showMinimap, setShowMinimap] = useState(true);
  const [editingSchemaName, setEditingSchemaName] = useState(false);
  const [tempSchemaName, setTempSchemaName] = useState("");
  const [controlPanelCollapsed, setControlPanelCollapsed] = useState(false);
  const [schemaInfoCollapsed, setSchemaInfoCollapsed] = useState(false);

  // Modal states
  const [showCreateTableModal, setShowCreateTableModal] = useState(false);
  const [showEditTableModal, setShowEditTableModal] = useState(false);
  const [showCreateRelationshipModal, setShowCreateRelationshipModal] =
    useState(false);
  const [showEditColumnModal, setShowEditColumnModal] = useState(false);
  const [showImportCSVModal, setShowImportCSVModal] = useState(false);
  const [selectedColumn, setSelectedColumn] = useState<any>(null);
  const [editingTableId, setEditingTableId] = useState<string>("");
  const [relationshipConnection, setRelationshipConnection] =
    useState<Connection | null>(null);

  const { autoLayout, calculatePosition } = useSchemaLayoutEngine();

  // Filter tables based on search term
  const filteredTables = useMemo(() => {
    if (!schema.tables) return [];
    if (!searchTerm) return schema.tables;

    return schema.tables.filter(
      (table) =>
        table.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
        table.description?.toLowerCase().includes(searchTerm.toLowerCase()) ||
        table.columns.some((col) =>
          col.name.toLowerCase().includes(searchTerm.toLowerCase())
        )
    );
  }, [schema.tables, searchTerm]);

  // Convert schema to React Flow nodes and edges
  useEffect(() => {
    if (!filteredTables.length) return;

    const flowNodes: Node[] = filteredTables.map((table, index) => ({
      id: table.table_id,
      type: "tableNode",
      position:
        table.position || calculatePosition(index, filteredTables.length),
      data: {
        table,
        onEdit: handleEditTable,
        onDelete: handleDeleteTable,
        onAddColumn: handleAddColumn,
        onEditColumn: handleEditColumn,
        onDeleteColumn: handleDeleteColumn,
        selected: selectedTable?.table_id === table.table_id,
        compactView: compactView,
      },
      draggable: true,
    }));

    const flowEdges: Edge[] = [];
    filteredTables.forEach((table) => {
      table.relationships?.forEach((relationship) => {
        // Only show edges if both source and target tables are visible
        const targetVisible = filteredTables.some(
          (t) => t.table_id === relationship.to_table_id
        );
        if (targetVisible) {
          flowEdges.push({
            id: relationship.relationship_id,
            type: "relationshipEdge",
            source: table.table_id,
            target: relationship.to_table_id,
            sourceHandle: relationship.from_column_id,
            targetHandle: relationship.to_column_id,
            data: {
              relationship,
              onEdit: handleEditRelationship,
              onDelete: handleDeleteRelationship,
            },
          });
        }
      });
    });

    setNodes(flowNodes);
    setEdges(flowEdges);
  }, [filteredTables, selectedTable, compactView]);

  // Fullscreen toggle handler
  const toggleFullscreen = useCallback(() => {
    setIsFullscreen(!isFullscreen);
  }, [isFullscreen]);

  // Zoom Controls Component (needs to be inside ReactFlow context)
  const ZoomControls: React.FC = () => {
    const { zoomIn, zoomOut, fitView: reactFlowFitView } = useReactFlow();

    const handleZoomToFit = useCallback(() => {
      reactFlowFitView({ padding: 0.1 });
    }, [reactFlowFitView]);

    const handleZoomOut = useCallback(() => {
      zoomOut();
    }, [zoomOut]);

    const handleZoomIn = useCallback(() => {
      zoomIn();
    }, [zoomIn]);

    return (
      <SpaceBetween direction="horizontal" size="xs">
        <Button onClick={handleZoomOut} iconName="zoom-out">
          Zoom Out
        </Button>
        <Button onClick={handleZoomToFit} iconName="zoom-to-fit">
          Fit to Screen
        </Button>
        <Button onClick={handleZoomIn} iconName="zoom-in">
          Zoom In
        </Button>
      </SpaceBetween>
    );
  };

  const onConnect = useCallback((params: Connection) => {
    if (params.source && params.target && params.source !== params.target) {
      setRelationshipConnection(params);
      setShowCreateRelationshipModal(true);
    }
  }, []);

  const handleCreateTable = useCallback(
    (tableData: any) => {
      let newTable: VisualTable = {
        table_id: `table_${Date.now()}`,
        name: tableData.name,
        description: tableData.description,
        columns: [],
        relationships: [],
        position: calculatePosition(
          schema.tables.length,
          schema.tables.length + 1
        ),
      };

      // Ensure the new table has a primary key
      newTable = ensureTableHasPrimaryKey(newTable) as VisualTable;

      const updatedSchema = {
        ...schema,
        tables: [...(schema.tables || []), newTable],
        table_count: (schema.table_count || 0) + 1,
      };

      onSchemaUpdate(updatedSchema);
      setShowCreateTableModal(false);
    },
    [schema, onSchemaUpdate, calculatePosition]
  );

  const handleImportCSVTable = useCallback(
    (importedTable: any) => {
      // Add position to the imported table
      const tableWithPosition: VisualTable = {
        ...importedTable,
        position: calculatePosition(
          schema.tables.length,
          schema.tables.length + 1
        ),
      };

      const updatedSchema = {
        ...schema,
        tables: [...(schema.tables || []), tableWithPosition],
        table_count: (schema.table_count || 0) + 1,
      };

      onSchemaUpdate(updatedSchema);
      setShowImportCSVModal(false);
    },
    [schema, onSchemaUpdate, calculatePosition]
  );

  // Get existing table names for validation
  const existingTableNames = useMemo(() => {
    return schema.tables?.map((table) => table.name) || [];
  }, [schema.tables]);

  const handleEditTable = useCallback((table: VisualTable) => {
    setSelectedTable(table as VisualTable);
    setShowEditTableModal(true);
  }, []);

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
    },
    [schema, onSchemaUpdate]
  );

  const handleAddColumn = useCallback(
    (tableId: string) => {
      const table = schema.tables.find((t) => t.table_id === tableId);
      if (table) {
        setSelectedTable(table as VisualTable);
        // This would open a column editor modal
        // For now, we'll add a placeholder column
        const newColumn = {
          column_id: `col_${Date.now()}`,
          name: "new_column",
          type: normalizeColumnType("varchar"),
          display_type: "varchar",
          nullable: true,
          mandatory: false,
          constraints: {
            primary_key: false,
            foreign_key: false,
            unique: false,
          },
        };

        const updatedTables = schema.tables.map((t) =>
          t.table_id === tableId
            ? { ...t, columns: [...(t.columns || []), newColumn] }
            : t
        );

        onSchemaUpdate({
          ...schema,
          tables: updatedTables,
        });
      }
    },
    [schema, onSchemaUpdate]
  );

  const handleEditColumn = useCallback((tableId: string, column: any) => {
    setSelectedColumn(column);
    setEditingTableId(tableId);
    setShowEditColumnModal(true);
  }, []);

  const handleDeleteColumn = useCallback(
    (tableId: string, columnId: string) => {
      if (!confirm("Are you sure you want to delete this column?")) {
        return;
      }

      const updatedTables = schema.tables.map((table) =>
        table.table_id === tableId
          ? {
              ...table,
              columns: table.columns.filter(
                (col) => col.column_id !== columnId
              ),
            }
          : table
      );

      onSchemaUpdate({
        ...schema,
        tables: updatedTables,
      });
    },
    [schema, onSchemaUpdate]
  );

  const handleCreateRelationship = useCallback(
    (relationshipData: any) => {
      console.log("🔗 Creating relationship with data:", relationshipData);
      console.log("🔗 Connection info:", relationshipConnection);

      if (!relationshipConnection) {
        console.log("❌ No relationship connection found");
        return;
      }

      const sourceTable = schema.tables.find(
        (t) => t.table_id === relationshipConnection.source
      );
      if (!sourceTable) {
        console.log(
          "❌ Source table not found:",
          relationshipConnection.source
        );
        return;
      }

      const newRelationship = {
        relationship_id: `rel_${Date.now()}`,
        name: relationshipData.name,
        type: relationshipData.type,
        from_column_id: relationshipConnection.sourceHandle || "",
        to_table_id: relationshipConnection.target || "",
        to_column_id: relationshipConnection.targetHandle || "",
        on_delete: relationshipData.on_delete,
        on_update: relationshipData.on_update,
      };

      console.log("🔗 New relationship object:", newRelationship);

      const updatedTables = schema.tables.map((table) =>
        table.table_id === sourceTable.table_id
          ? {
              ...table,
              relationships: [...(table.relationships || []), newRelationship],
            }
          : table
      );

      console.log(
        "🔗 Updated tables with relationships:",
        updatedTables.map((t) => ({
          name: t.name,
          relationshipCount: t.relationships?.length || 0,
        }))
      );

      onSchemaUpdate({
        ...schema,
        tables: updatedTables,
      });

      setShowCreateRelationshipModal(false);
      setRelationshipConnection(null);
    },
    [relationshipConnection, schema, onSchemaUpdate]
  );

  const handleEditRelationship = useCallback((relationship: any) => {
    console.log("Edit relationship:", relationship);
  }, []);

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

      onSchemaUpdate({
        ...schema,
        tables: updatedTables,
      });
    },
    [schema, onSchemaUpdate]
  );

  const handleAutoLayout = useCallback(() => {
    const layoutedElements = autoLayout(nodes, edges);
    setNodes(layoutedElements.nodes);
    setEdges(layoutedElements.edges);
  }, [nodes, edges, autoLayout]);

  const handleNodeDragStop = useCallback(
    (event: any, node: Node) => {
      // Update table position in schema
      const updatedTables = schema.tables.map((table) =>
        table.table_id === node.id
          ? { ...table, position: node.position }
          : table
      );

      onSchemaUpdate({
        ...schema,
        tables: updatedTables,
      });
    },
    [schema, onSchemaUpdate]
  );

  const handleSchemaNameEdit = useCallback(() => {
    setTempSchemaName(schema.name);
    setEditingSchemaName(true);
  }, [schema.name]);

  const handleSchemaNameSave = useCallback(() => {
    if (tempSchemaName.trim() && tempSchemaName.trim() !== schema.name) {
      onSchemaUpdate({
        ...schema,
        name: tempSchemaName.trim(),
      });
    }
    setEditingSchemaName(false);
    setTempSchemaName("");
  }, [tempSchemaName, schema, onSchemaUpdate]);

  const handleSchemaNameCancel = useCallback(() => {
    setEditingSchemaName(false);
    setTempSchemaName("");
  }, []);

  const handleSchemaNameKeyPress = useCallback(
    (event: any) => {
      if (event.detail.key === "Enter") {
        handleSchemaNameSave();
      } else if (event.detail.key === "Escape") {
        handleSchemaNameCancel();
      }
    },
    [handleSchemaNameSave, handleSchemaNameCancel]
  );

  return (
    <div
      style={{
        height: isFullscreen ? "100vh" : "800px",
        width: "100%",
        position: isFullscreen ? "fixed" : "relative",
        top: isFullscreen ? 0 : "auto",
        left: isFullscreen ? 0 : "auto",
        zIndex: isFullscreen ? 1000 : "auto",
        background: "white",
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStop={handleNodeDragStop}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        fitView
        attributionPosition="bottom-left"
        minZoom={0.1}
        maxZoom={4}
        defaultViewport={{ x: 0, y: 0, zoom: 0.5 }}
      >
        {/* Main Control Panel */}
        <Panel position="top-left">
          <div
            style={{
              background: "white",
              padding: controlPanelCollapsed ? "8px" : "12px",
              borderRadius: "8px",
              boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
              minWidth: controlPanelCollapsed ? "auto" : "320px",
            }}
          >
            <SpaceBetween
              direction="vertical"
              size={controlPanelCollapsed ? "xs" : "l"}
            >
              {/* Collapse Toggle */}
              <SpaceBetween direction="horizontal" size="xs">
                <Button
                  variant="icon"
                  iconName={
                    controlPanelCollapsed ? "angle-right" : "angle-left"
                  }
                  onClick={() =>
                    setControlPanelCollapsed(!controlPanelCollapsed)
                  }
                  ariaLabel={
                    controlPanelCollapsed ? "Expand panel" : "Collapse panel"
                  }
                />
                {controlPanelCollapsed && (
                  <Box variant="small" color="text-body-secondary">
                    Controls
                  </Box>
                )}
              </SpaceBetween>

              {!controlPanelCollapsed && (
                <>
                  {/* Primary Actions */}
                  <div style={{ marginBottom: "16px" }}>
                    <SpaceBetween direction="horizontal" size="xs">
                      <Button
                        variant="primary"
                        onClick={() => setShowCreateTableModal(true)}
                      >
                        Add Table
                      </Button>
                      <Button
                        onClick={() => setShowImportCSVModal(true)}
                        iconName="upload"
                      >
                        Import CSV
                      </Button>
                      <Button onClick={handleAutoLayout}>Auto Layout</Button>
                      <Button
                        variant="normal"
                        onClick={toggleFullscreen}
                        iconName={
                          isFullscreen ? "exit-full-screen" : "zoom-to-fit"
                        }
                      >
                        {isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                      </Button>
                    </SpaceBetween>
                  </div>

                  {/* View Controls */}
                  <div style={{ marginBottom: "16px" }}>
                    <SpaceBetween direction="horizontal" size="s">
                      <Toggle
                        onChange={({ detail }) =>
                          setCompactView(detail.checked)
                        }
                        checked={compactView}
                      >
                        Compact View
                      </Toggle>
                      <Toggle
                        onChange={({ detail }) =>
                          setShowMinimap(detail.checked)
                        }
                        checked={showMinimap}
                      >
                        Mini Map
                      </Toggle>
                    </SpaceBetween>
                  </div>

                  {/* Search */}
                  <div style={{ marginBottom: "16px" }}>
                    <Input
                      value={searchTerm}
                      onChange={({ detail }) => setSearchTerm(detail.value)}
                      placeholder="Search tables, columns..."
                      type="search"
                    />
                  </div>

                  {/* Zoom Controls */}
                  <div style={{ marginBottom: "16px" }}>
                    <ZoomControls />
                  </div>

                  {/* Loading Status */}
                  {loading && (
                    <StatusIndicator type="loading">
                      Updating schema...
                    </StatusIndicator>
                  )}
                </>
              )}
            </SpaceBetween>
          </div>
        </Panel>

        {/* Schema Info Panel */}
        <Panel position="top-right">
          <div
            style={{
              background: "white",
              padding: schemaInfoCollapsed ? "8px" : "12px",
              borderRadius: "8px",
              boxShadow: "0 2px 8px rgba(0,0,0,0.1)",
              minWidth: schemaInfoCollapsed ? "auto" : "280px",
            }}
          >
            <SpaceBetween
              direction="vertical"
              size={schemaInfoCollapsed ? "xs" : "xs"}
            >
              {/* Collapse Toggle */}
              <SpaceBetween direction="horizontal" size="xs">
                <Button
                  variant="icon"
                  iconName={schemaInfoCollapsed ? "angle-left" : "angle-right"}
                  onClick={() => setSchemaInfoCollapsed(!schemaInfoCollapsed)}
                  ariaLabel={
                    schemaInfoCollapsed ? "Expand panel" : "Collapse panel"
                  }
                />
                {schemaInfoCollapsed ? (
                  <Box variant="small" color="text-body-secondary">
                    Schema Info
                  </Box>
                ) : (
                  <Box variant="h4">
                    Schema:{" "}
                    {editingSchemaName ? (
                      <div
                        style={{
                          display: "inline-block",
                          width: "200px",
                          marginLeft: "8px",
                        }}
                      >
                        <Input
                          value={tempSchemaName}
                          onChange={({ detail }) =>
                            setTempSchemaName(detail.value)
                          }
                          onKeyDown={handleSchemaNameKeyPress}
                          onBlur={handleSchemaNameSave}
                          placeholder="Enter schema name"
                          autoFocus
                        />
                      </div>
                    ) : (
                      <span
                        onClick={handleSchemaNameEdit}
                        style={{
                          cursor: "pointer",
                          textDecoration: "underline",
                          color: "#0073bb",
                          marginLeft: "8px",
                        }}
                        title="Click to edit schema name"
                      >
                        {schema.name}
                      </span>
                    )}
                  </Box>
                )}
              </SpaceBetween>

              {!schemaInfoCollapsed && (
                <>
                  <Box>
                    <strong>Tables:</strong> {filteredTables.length}/
                    {schema.tables?.length || 0}
                  </Box>
                  <Box>
                    <strong>Relationships:</strong>{" "}
                    {schema.tables?.reduce(
                      (count, table) =>
                        count + (table.relationships?.length || 0),
                      0
                    ) || 0}
                  </Box>
                  {searchTerm && (
                    <Box color="text-status-info">
                      <strong>Filtered:</strong> {filteredTables.length} tables
                      shown
                    </Box>
                  )}
                  <Box variant="small" color="text-body-secondary">
                    {compactView ? "Compact View" : "Detailed View"}
                  </Box>
                  <Box variant="small" color="text-body-secondary">
                    💡 Click relationship lines to select, then use × button to
                    delete
                  </Box>
                </>
              )}
            </SpaceBetween>
          </div>
        </Panel>

        {/* Enhanced Controls */}
        <Controls showZoom={false} showInteractive={false} />

        {/* Conditional MiniMap */}
        {showMinimap && (
          <MiniMap
            nodeColor={(node) => {
              const table = schema.tables?.find((t) => t.table_id === node.id);
              const relationshipCount = table?.relationships?.length || 0;
              if (relationshipCount > 3) return "#ff6b6b"; // High connectivity
              if (relationshipCount > 1) return "#ffd93d"; // Medium connectivity
              return "#6bcf7f"; // Low connectivity
            }}
            maskColor="rgba(50, 50, 50, 0.6)"
          />
        )}

        <Background />
      </ReactFlow>

      {/* Create Table Modal */}
      <CreateTableModal
        visible={showCreateTableModal}
        onDismiss={() => setShowCreateTableModal(false)}
        onSubmit={handleCreateTable}
      />

      {/* Edit Table Modal - Coming Soon */}
      {selectedTable && showEditTableModal && (
        <Modal
          onDismiss={() => {
            setShowEditTableModal(false);
            setSelectedTable(null);
          }}
          visible={showEditTableModal}
          closeAriaLabel="Close modal"
          header="Edit Table (Coming Soon)"
        >
          <Box>
            Table editing functionality will be available in the next update.
            Currently editing: <strong>{selectedTable.name}</strong>
          </Box>
        </Modal>
      )}

      {/* Create Relationship Modal */}
      {relationshipConnection && (
        <CreateRelationshipModal
          visible={showCreateRelationshipModal}
          connection={relationshipConnection}
          schema={schema}
          onDismiss={() => {
            setShowCreateRelationshipModal(false);
            setRelationshipConnection(null);
          }}
          onSubmit={handleCreateRelationship}
        />
      )}

      {/* Edit Column Modal */}
      {selectedColumn && (
        <EditColumnModal
          visible={showEditColumnModal}
          column={selectedColumn}
          onDismiss={() => {
            setShowEditColumnModal(false);
            setSelectedColumn(null);
            setEditingTableId("");
          }}
          onSubmit={(updatedColumn) => {
            const updatedTables = schema.tables.map((table) =>
              table.table_id === editingTableId
                ? {
                    ...table,
                    columns: table.columns.map((col) =>
                      col.column_id === updatedColumn.column_id
                        ? updatedColumn
                        : col
                    ),
                  }
                : table
            );

            onSchemaUpdate({
              ...schema,
              tables: updatedTables,
            });

            setShowEditColumnModal(false);
            setSelectedColumn(null);
            setEditingTableId("");
          }}
        />
      )}

      {/* Import Table from CSV Modal */}
      <ImportTableFromCSVModal
        visible={showImportCSVModal}
        onDismiss={() => setShowImportCSVModal(false)}
        onImport={handleImportCSVTable}
        existingTableNames={existingTableNames}
      />
    </div>
  );
};

export default VisualBuilder;
