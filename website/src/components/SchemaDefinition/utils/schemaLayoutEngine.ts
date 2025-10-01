import dagre from "dagre";
import { Edge, Node } from "reactflow";
import { Position } from "../../../types/schema";

export interface LayoutOptions {
  direction: "TB" | "BT" | "LR" | "RL";
  nodeWidth: number;
  nodeHeight: number;
  rankSep: number;
  nodeSep: number;
}

const defaultLayoutOptions: LayoutOptions = {
  direction: "TB",
  nodeWidth: 300,
  nodeHeight: 200,
  rankSep: 150,
  nodeSep: 100,
};

export const useSchemaLayoutEngine = () => {
  const autoLayout = (
    nodes: Node[],
    edges: Edge[],
    options: Partial<LayoutOptions> = {}
  ) => {
    const layoutOptions = { ...defaultLayoutOptions, ...options };

    // Create a new directed graph
    const dagreGraph = new dagre.graphlib.Graph();
    dagreGraph.setDefaultEdgeLabel(() => ({}));
    dagreGraph.setGraph({
      rankdir: layoutOptions.direction,
      ranksep: layoutOptions.rankSep,
      nodesep: layoutOptions.nodeSep,
    });

    // Add nodes to the graph
    nodes.forEach((node) => {
      dagreGraph.setNode(node.id, {
        width: layoutOptions.nodeWidth,
        height: layoutOptions.nodeHeight,
      });
    });

    // Add edges to the graph
    edges.forEach((edge) => {
      dagreGraph.setEdge(edge.source, edge.target);
    });

    // Calculate layout
    dagre.layout(dagreGraph);

    // Apply calculated positions to nodes
    const layoutedNodes = nodes.map((node) => {
      const nodeWithPosition = dagreGraph.node(node.id);
      return {
        ...node,
        position: {
          x: nodeWithPosition.x - layoutOptions.nodeWidth / 2,
          y: nodeWithPosition.y - layoutOptions.nodeHeight / 2,
        },
      };
    });

    return {
      nodes: layoutedNodes,
      edges,
    };
  };

  const calculatePosition = (index: number, totalNodes: number): Position => {
    // Simple grid layout for new tables
    const columns = Math.ceil(Math.sqrt(totalNodes));
    const row = Math.floor(index / columns);
    const col = index % columns;

    return {
      x: col * 350 + 50,
      y: row * 250 + 50,
    };
  };

  const arrangeInCircle = (
    nodes: Node[],
    centerX = 400,
    centerY = 300,
    radius = 200
  ) => {
    const angleStep = (2 * Math.PI) / nodes.length;

    return nodes.map((node, index) => ({
      ...node,
      position: {
        x: centerX + radius * Math.cos(index * angleStep) - 150,
        y: centerY + radius * Math.sin(index * angleStep) - 100,
      },
    }));
  };

  const arrangeInGrid = (nodes: Node[], columns = 3, spacing = 350) => {
    return nodes.map((node, index) => {
      const row = Math.floor(index / columns);
      const col = index % columns;

      return {
        ...node,
        position: {
          x: col * spacing + 50,
          y: row * (spacing * 0.7) + 50,
        },
      };
    });
  };

  const arrangeByRelationships = (nodes: Node[], edges: Edge[]) => {
    // Group nodes by their relationship depth
    const nodeDepths = new Map<string, number>();
    const visited = new Set<string>();

    // Find root nodes (nodes with no incoming edges)
    const rootNodes = nodes.filter(
      (node) => !edges.some((edge) => edge.target === node.id)
    );

    // If no root nodes, pick the first node
    if (rootNodes.length === 0 && nodes.length > 0) {
      rootNodes.push(nodes[0]);
    }

    // Breadth-first traversal to assign depths
    const queue = rootNodes.map((node) => ({ id: node.id, depth: 0 }));

    while (queue.length > 0) {
      const current = queue.shift()!;

      if (visited.has(current.id)) continue;
      visited.add(current.id);
      nodeDepths.set(current.id, current.depth);

      // Find children of current node
      const children = edges
        .filter((edge) => edge.source === current.id)
        .map((edge) => edge.target)
        .filter((targetId) => !visited.has(targetId));

      children.forEach((childId) => {
        queue.push({ id: childId, depth: current.depth + 1 });
      });
    }

    // Group nodes by depth
    const depthGroups = new Map<number, Node[]>();
    nodes.forEach((node) => {
      const depth = nodeDepths.get(node.id) || 0;
      if (!depthGroups.has(depth)) {
        depthGroups.set(depth, []);
      }
      depthGroups.get(depth)!.push(node);
    });

    // Position nodes
    const layoutedNodes: Node[] = [];
    let currentY = 50;

    Array.from(depthGroups.entries())
      .sort(([a], [b]) => a - b)
      .forEach(([depth, depthNodes]) => {
        const nodesInRow = depthNodes.length;
        const rowWidth = nodesInRow * 350;
        const startX = Math.max(50, (1200 - rowWidth) / 2); // Center the row

        depthNodes.forEach((node, index) => {
          layoutedNodes.push({
            ...node,
            position: {
              x: startX + index * 350,
              y: currentY,
            },
          });
        });

        currentY += 250; // Move to next row
      });

    return layoutedNodes;
  };

  const optimizeLayout = (nodes: Node[], edges: Edge[]) => {
    // Try different layout strategies and pick the best one
    const strategies = [
      () => autoLayout(nodes, edges, { direction: "TB" }),
      () => autoLayout(nodes, edges, { direction: "LR" }),
      () => ({ nodes: arrangeByRelationships(nodes, edges), edges }),
      () => ({ nodes: arrangeInGrid(nodes), edges }),
    ];

    // For now, use the relationship-based layout as it's most meaningful
    // In the future, we could add scoring to pick the best layout
    return { nodes: arrangeByRelationships(nodes, edges), edges };
  };

  const detectCycles = (edges: Edge[]): string[] => {
    const graph = new Map<string, string[]>();
    const visited = new Set<string>();
    const recursionStack = new Set<string>();
    const cycles: string[] = [];

    // Build adjacency list
    edges.forEach((edge) => {
      if (!graph.has(edge.source)) {
        graph.set(edge.source, []);
      }
      graph.get(edge.source)!.push(edge.target);
    });

    const dfs = (node: string, path: string[]): void => {
      if (recursionStack.has(node)) {
        // Found a cycle
        const cycleStart = path.indexOf(node);
        const cycle = path.slice(cycleStart).concat(node);
        cycles.push(`Cycle detected: ${cycle.join(" → ")}`);
        return;
      }

      if (visited.has(node)) return;

      visited.add(node);
      recursionStack.add(node);
      path.push(node);

      const neighbors = graph.get(node) || [];
      neighbors.forEach((neighbor) => {
        dfs(neighbor, [...path]);
      });

      recursionStack.delete(node);
      path.pop();
    };

    // Check for cycles from all nodes
    Array.from(
      new Set([...edges.map((e) => e.source), ...edges.map((e) => e.target)])
    ).forEach((node) => {
      if (!visited.has(node)) {
        dfs(node, []);
      }
    });

    return cycles;
  };

  const validateLayout = (nodes: Node[], edges: Edge[]) => {
    const issues: string[] = [];

    // Check for overlapping nodes
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const node1 = nodes[i];
        const node2 = nodes[j];

        const distance = Math.sqrt(
          Math.pow(node1.position.x - node2.position.x, 2) +
            Math.pow(node1.position.y - node2.position.y, 2)
        );

        if (distance < 100) {
          issues.push(
            `Tables "${node1.id}" and "${node2.id}" are too close together`
          );
        }
      }
    }

    // Check for cycles in relationships
    const cycles = detectCycles(edges);
    issues.push(...cycles);

    return {
      isValid: issues.length === 0,
      issues,
    };
  };

  return {
    autoLayout,
    calculatePosition,
    arrangeInCircle,
    arrangeInGrid,
    arrangeByRelationships,
    optimizeLayout,
    validateLayout,
    detectCycles,
  };
};
