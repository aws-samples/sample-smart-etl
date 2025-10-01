import React from "react";
import { EdgeLabelRenderer, EdgeProps, getBezierPath } from "reactflow";
import { Relationship } from "../../../types/schema";

interface RelationshipEdgeData {
  relationship: Relationship;
  onEdit: (relationship: Relationship) => void;
  onDelete: (relationshipId: string) => void;
}

const RelationshipEdge: React.FC<EdgeProps<RelationshipEdgeData>> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}) => {
  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  if (!data) return null;

  const { relationship, onEdit, onDelete } = data;

  const getRelationshipStyle = (type: string) => {
    switch (type) {
      case "one-to-one":
        return {
          stroke: "#2196f3",
          strokeWidth: 2,
          strokeDasharray: "5,5",
        };
      case "one-to-many":
        return {
          stroke: "#4caf50",
          strokeWidth: 2,
        };
      case "many-to-one":
        return {
          stroke: "#ff9800",
          strokeWidth: 2,
        };
      case "many-to-many":
        return {
          stroke: "#9c27b0",
          strokeWidth: 3,
          strokeDasharray: "10,5",
        };
      default:
        return {
          stroke: "#666",
          strokeWidth: 1,
        };
    }
  };

  const getRelationshipSymbol = (type: string) => {
    switch (type) {
      case "one-to-one":
        return "1:1";
      case "one-to-many":
        return "1:∞";
      case "many-to-one":
        return "∞:1";
      case "many-to-many":
        return "∞:∞";
      default:
        return "";
    }
  };

  const relationshipStyle = getRelationshipStyle(relationship.type);

  return (
    <>
      <path
        id={id}
        className="react-flow__edge-path"
        d={edgePath}
        style={{
          ...relationshipStyle,
          opacity: selected ? 1 : 0.8,
        }}
        markerEnd="url(#arrowhead)"
      />

      {/* Relationship Label */}
      <EdgeLabelRenderer>
        <div
          style={{
            position: "absolute",
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
            display: "flex",
            alignItems: "center",
            gap: "4px",
          }}
        >
          {/* Main relationship label */}
          <div
            style={{
              background: selected ? "#1976d2" : "white",
              color: selected ? "white" : "black",
              padding: "4px 8px",
              borderRadius: "4px",
              fontSize: "11px",
              fontWeight: "bold",
              border: "1px solid #ddd",
              boxShadow: "0 1px 3px rgba(0,0,0,0.1)",
              cursor: "pointer",
              userSelect: "none",
            }}
            onClick={() => onEdit(relationship)}
            title={`${relationship.name || "Relationship"} - Click to edit`}
          >
            {getRelationshipSymbol(relationship.type)}
            {relationship.name && (
              <div style={{ fontSize: "9px", opacity: 0.8 }}>
                {relationship.name}
              </div>
            )}
          </div>

          {/* Delete button - always visible when selected, or on hover */}
          {selected && (
            <button
              style={{
                background: "#dc3545",
                color: "white",
                border: "none",
                borderRadius: "50%",
                width: "20px",
                height: "20px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                fontSize: "12px",
                lineHeight: "1",
                boxShadow: "0 1px 3px rgba(0,0,0,0.2)",
                zIndex: 1000,
                position: "relative",
                pointerEvents: "auto",
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (
                  confirm("Are you sure you want to delete this relationship?")
                ) {
                  onDelete(relationship.relationship_id);
                }
              }}
              onMouseDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
              }}
              title="Delete relationship"
            >
              ×
            </button>
          )}
        </div>
      </EdgeLabelRenderer>

      {/* Arrow marker definition */}
      <defs>
        <marker
          id="arrowhead"
          markerWidth="10"
          markerHeight="7"
          refX="9"
          refY="3.5"
          orient="auto"
        >
          <polygon points="0 0, 10 3.5, 0 7" fill={relationshipStyle.stroke} />
        </marker>
      </defs>
    </>
  );
};

export default RelationshipEdge;
