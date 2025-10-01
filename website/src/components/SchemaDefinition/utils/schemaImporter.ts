import yaml from "js-yaml";
import {
  Column,
  ColumnType,
  Relationship,
  RelationshipType,
  Schema,
  Table,
} from "../../../types/schema";

export interface ImportResult {
  success: boolean;
  schema?: Schema;
  errors: string[];
  warnings: string[];
}

export interface TableImportResult {
  success: boolean;
  table?: Table;
  errors: string[];
  warnings: string[];
}

export interface ParsedCSVData {
  headers: string[];
  rows: string[][];
  columnTypes: ColumnTypeInference[];
}

export interface ColumnTypeInference {
  columnName: string;
  inferredType: ColumnType;
  confidence: number; // 0-1 based on how many rows match the type
  samples: string[]; // Sample values for user review
  nullable: boolean;
  suggestedAsPrimaryKey: boolean;
}

export interface ParsedSQLTable {
  name: string;
  columns: ParsedSQLColumn[];
  constraints: ParsedSQLConstraint[];
  foreignKeys: ParsedSQLForeignKey[];
}

export interface ParsedSQLColumn {
  name: string;
  type: string;
  nullable: boolean;
  defaultValue?: string;
  autoIncrement: boolean;
  primaryKey: boolean;
  unique: boolean;
}

export interface ParsedSQLConstraint {
  type: "PRIMARY KEY" | "UNIQUE" | "KEY" | "INDEX";
  name?: string;
  columns: string[];
}

export interface ParsedSQLForeignKey {
  name?: string;
  column: string;
  referencedTable: string;
  referencedColumn: string;
  onDelete?: string;
  onUpdate?: string;
}

/**
 * Import schema from YAML file (exported schema)
 */
export function importFromYAML(yamlContent: string): ImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    const data = yaml.load(yamlContent) as any;

    if (!data || typeof data !== "object") {
      return {
        success: false,
        errors: ["Invalid YAML format"],
        warnings: [],
      };
    }

    // Validate required fields
    if (!data.name) {
      errors.push("Schema name is required");
    }

    if (!data.tables || !Array.isArray(data.tables)) {
      errors.push("Schema must contain a tables array");
    }

    if (errors.length > 0) {
      return { success: false, errors, warnings };
    }

    // Convert to our schema format
    const schema: Schema = {
      schema_id: `imported_${Date.now()}`,
      name: data.name,
      description: data.description || "",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      table_count: data.tables?.length || 0,
      processing_order_set: Boolean(data.processing_order?.length),
      processing_order: data.processing_order || [],
      tables: [],
    };

    // Convert tables
    for (const tableData of data.tables) {
      try {
        const table = convertYAMLTable(tableData);
        schema.tables.push(table);
      } catch (error) {
        errors.push(`Error converting table ${tableData.name}: ${error}`);
      }
    }

    if (errors.length > 0) {
      return { success: false, errors, warnings };
    }

    return {
      success: true,
      schema,
      errors: [],
      warnings,
    };
  } catch (error) {
    return {
      success: false,
      errors: [`YAML parsing error: ${error}`],
      warnings: [],
    };
  }
}

/**
 * Import schema from SQL file
 */
export function importFromSQL(
  sqlContent: string,
  schemaName: string
): ImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    const tables = parseSQLTables(sqlContent);

    if (tables.length === 0) {
      return {
        success: false,
        errors: ["No tables found in SQL file"],
        warnings: [],
      };
    }

    // Create schema
    const schema: Schema = {
      schema_id: `imported_${Date.now()}`,
      name: schemaName,
      description: "Imported from SQL file",
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      table_count: tables.length,
      processing_order_set: false,
      processing_order: [],
      tables: [],
    };

    // Convert SQL tables to our format
    for (const sqlTable of tables) {
      try {
        const table = convertSQLTable(sqlTable);
        schema.tables.push(table);
      } catch (error) {
        errors.push(`Error converting table ${sqlTable.name}: ${error}`);
      }
    }

    // Create relationships from foreign keys
    createRelationshipsFromForeignKeys(schema.tables, tables);

    if (errors.length > 0 && schema.tables.length === 0) {
      return { success: false, errors, warnings };
    }

    return {
      success: true,
      schema,
      errors,
      warnings,
    };
  } catch (error) {
    return {
      success: false,
      errors: [`SQL parsing error: ${error}`],
      warnings: [],
    };
  }
}

/**
 * Convert YAML table data to our Table format
 */
function convertYAMLTable(tableData: any): Table {
  const table: Table = {
    table_id: tableData.table_id || `table_${Date.now()}_${Math.random()}`,
    name: tableData.name,
    description: tableData.description,
    columns: [],
    relationships: [],
  };

  // Convert columns
  if (tableData.columns && Array.isArray(tableData.columns)) {
    for (const colData of tableData.columns) {
      const column: Column = {
        column_id: colData.column_id || `col_${Date.now()}_${Math.random()}`,
        name: colData.name,
        type: colData.type as ColumnType,
        description: colData.description,
        nullable: colData.nullable !== false,
        mandatory: colData.mandatory === true,
        default_value: colData.default_value,
        constraints: {
          primary_key: colData.constraints?.primary_key === true,
          foreign_key: colData.constraints?.foreign_key === true,
          unique: colData.constraints?.unique === true,
        },
      };
      table.columns.push(column);
    }
  }

  // Convert relationships
  if (tableData.relationships && Array.isArray(tableData.relationships)) {
    table.relationships = table.relationships || [];
    for (const relData of tableData.relationships) {
      const relationship: Relationship = {
        relationship_id:
          relData.relationship_id || `rel_${Date.now()}_${Math.random()}`,
        name: relData.name,
        type: relData.type as RelationshipType,
        from_column_id: relData.from_column_id,
        to_table_id: relData.to_table_id,
        to_column_id: relData.to_column_id,
        on_delete: relData.on_delete,
        on_update: relData.on_update,
      };
      table.relationships.push(relationship);
    }
  }

  return table;
}

/**
 * Parse SQL content to extract table definitions
 */
function parseSQLTables(sqlContent: string): ParsedSQLTable[] {
  const tables: ParsedSQLTable[] = [];

  // Remove comments and normalize whitespace
  const cleanSQL = sqlContent
    .replace(/\/\*[\s\S]*?\*\//g, "") // Remove /* */ comments
    .replace(/#[^\n\r]*/g, "") // Remove # comments
    .replace(/--[^\n\r]*/g, "") // Remove -- comments
    .replace(/\s+/g, " ")
    .trim();

  // Extract CREATE TABLE statements
  const createTableRegex =
    /CREATE\s+TABLE\s+`?(\w+)`?\s*\(([\s\S]*?)\)\s*ENGINE/gi;
  let match;

  while ((match = createTableRegex.exec(cleanSQL)) !== null) {
    const tableName = match[1];
    const tableDefinition = match[2];

    try {
      const table = parseTableDefinition(tableName, tableDefinition);
      tables.push(table);
    } catch (error) {
      console.warn(`Failed to parse table ${tableName}:`, error);
    }
  }

  return tables;
}

/**
 * Parse individual table definition
 */
function parseTableDefinition(
  tableName: string,
  definition: string
): ParsedSQLTable {
  const table: ParsedSQLTable = {
    name: tableName,
    columns: [],
    constraints: [],
    foreignKeys: [],
  };

  // Split by commas but be careful with nested parentheses
  const parts = splitTableDefinition(definition);

  console.log(`\nParsing table ${tableName} with ${parts.length} parts:`);

  for (const part of parts) {
    const trimmedPart = part.trim();
    console.log(
      `  Part: "${trimmedPart.substring(0, 80)}${
        trimmedPart.length > 80 ? "..." : ""
      }"`
    );

    if (trimmedPart.match(/^PRIMARY\s+KEY/i)) {
      // Primary key constraint
      console.log(`    -> Primary key constraint`);
      const constraint = parsePrimaryKeyConstraint(trimmedPart);
      if (constraint) {
        table.constraints.push(constraint);
        // Mark columns as primary key
        for (const colName of constraint.columns) {
          const column = table.columns.find((c) => c.name === colName);
          if (column) {
            column.primaryKey = true;
          }
        }
      }
    } else if (trimmedPart.match(/^(UNIQUE\s+)?KEY/i)) {
      // Index/Key constraint
      console.log(`    -> Index/Key constraint`);
      const constraint = parseKeyConstraint(trimmedPart);
      if (constraint) {
        table.constraints.push(constraint);
      }
    } else if (trimmedPart.match(/^CONSTRAINT.*FOREIGN\s+KEY/i)) {
      // Foreign key constraint
      console.log(`    -> Foreign key constraint`);
      const foreignKey = parseForeignKeyConstraint(trimmedPart);
      if (foreignKey) {
        table.foreignKeys.push(foreignKey);
      }
    } else if (trimmedPart.match(/^CONSTRAINT.*CHECK/i)) {
      // Check constraint (skip for now)
      console.log(`    -> Check constraint (skipped)`);
    } else if (trimmedPart.match(/^`?\w+`?\s+\w+/)) {
      // This is a column definition (starts with column name followed by type)
      console.log(`    -> Column definition`);
      const column = parseColumnDefinition(trimmedPart);
      if (column) {
        table.columns.push(column);
      }
    } else {
      console.log(`    -> Unrecognized part`);
    }
  }

  console.log(
    `  Table ${tableName}: ${table.columns.length} columns, ${table.constraints.length} constraints, ${table.foreignKeys.length} FKs`
  );
  return table;
}

/**
 * Split table definition by commas, respecting nested parentheses
 */
function splitTableDefinition(definition: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuotes = false;
  let quoteChar = "";

  for (let i = 0; i < definition.length; i++) {
    const char = definition[i];
    const prevChar = i > 0 ? definition[i - 1] : "";

    if ((char === '"' || char === "'") && prevChar !== "\\") {
      if (!inQuotes) {
        inQuotes = true;
        quoteChar = char;
      } else if (char === quoteChar) {
        inQuotes = false;
        quoteChar = "";
      }
    }

    if (!inQuotes) {
      if (char === "(") {
        depth++;
      } else if (char === ")") {
        depth--;
      } else if (char === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
        continue;
      }
    }

    current += char;
  }

  if (current.trim()) {
    parts.push(current.trim());
  }

  return parts;
}

/**
 * Parse column definition
 */
function parseColumnDefinition(definition: string): ParsedSQLColumn | null {
  const match = definition.match(
    /^`?(\w+)`?\s+([^,\s]+(?:\([^)]*\))?)\s*(.*)/i
  );
  if (!match) return null;

  const name = match[1];
  const type = match[2];
  const modifiers = match[3] || "";

  return {
    name,
    type: normalizeColumnType(type),
    nullable: !modifiers.match(/NOT\s+NULL/i),
    defaultValue: extractDefaultValue(modifiers),
    autoIncrement: modifiers.match(/AUTO_INCREMENT/i) !== null,
    primaryKey: false, // Will be set by constraint parsing
    unique: modifiers.match(/UNIQUE/i) !== null,
  };
}

/**
 * Parse primary key constraint
 */
function parsePrimaryKeyConstraint(
  constraint: string
): ParsedSQLConstraint | null {
  const match = constraint.match(/PRIMARY\s+KEY\s*\(([^)]+)\)/i);
  if (!match) return null;

  const columns = match[1]
    .split(",")
    .map((col) => col.trim().replace(/[`'"]/g, ""));

  return {
    type: "PRIMARY KEY",
    columns,
  };
}

/**
 * Parse key/index constraint
 */
function parseKeyConstraint(constraint: string): ParsedSQLConstraint | null {
  const match = constraint.match(
    /(UNIQUE\s+)?KEY\s+(?:`?(\w+)`?\s+)?\(([^)]+)\)/i
  );
  if (!match) return null;

  const isUnique = match[1] !== undefined;
  const name = match[2];
  const columns = match[3]
    .split(",")
    .map((col) => col.trim().replace(/[`'"]/g, "").split("(")[0]);

  return {
    type: isUnique ? "UNIQUE" : "KEY",
    name,
    columns,
  };
}

/**
 * Parse foreign key constraint
 */
function parseForeignKeyConstraint(
  constraint: string
): ParsedSQLForeignKey | null {
  console.log(`Parsing FK constraint: ${constraint}`);

  const match = constraint.match(
    /CONSTRAINT\s+(?:`?(\w+)`?\s+)?FOREIGN\s+KEY\s*\(`?(\w+)`?\)\s+REFERENCES\s+`?(\w+)`?\s*\(`?(\w+)`?\)(?:\s+ON\s+DELETE\s+(\w+(?:\s+\w+)?))?\s*(?:ON\s+UPDATE\s+(\w+(?:\s+\w+)?))?/i
  );

  if (!match) {
    console.log(`FK constraint did not match regex`);
    return null;
  }

  const foreignKey = {
    name: match[1],
    column: match[2],
    referencedTable: match[3],
    referencedColumn: match[4],
    onDelete: match[5],
    onUpdate: match[6],
  };

  console.log(`Parsed FK:`, foreignKey);
  return foreignKey;
}

/**
 * Extract default value from column modifiers
 */
function extractDefaultValue(modifiers: string): string | undefined {
  const match = modifiers.match(/DEFAULT\s+(.+?)(?:\s|$)/i);
  if (!match) return undefined;

  let value = match[1].trim();

  // Remove quotes if present
  if (
    (value.startsWith("'") && value.endsWith("'")) ||
    (value.startsWith('"') && value.endsWith('"'))
  ) {
    value = value.slice(1, -1);
  }

  // Handle special MySQL defaults
  if (value.match(/^(current_timestamp|now)\(\)$/i)) {
    return "CURRENT_TIMESTAMP";
  }

  return value === "0000-00-00" || value === "0000-00-00 00:00:00"
    ? undefined
    : value;
}

/**
 * Normalize MySQL column types to backend-supported types only
 */
function normalizeColumnType(mysqlType: string): ColumnType {
  const type = mysqlType.toLowerCase().replace(/\([^)]*\)/, "");

  switch (type) {
    case "varchar":
    case "char":
      return "string";
    case "text":
    case "mediumtext":
    case "longtext":
      return "text";
    case "int":
    case "integer":
    case "smallint":
    case "tinyint":
    case "mediumint":
    case "bigint":
      return "integer";
    case "float":
    case "double":
    case "decimal":
      return "float";
    case "boolean":
    case "bool":
      return "boolean";
    case "date":
      return "date";
    case "datetime":
    case "timestamp":
      return "datetime";
    default:
      return "string"; // Default fallback
  }
}

/**
 * Convert parsed SQL table to our Table format
 */
function convertSQLTable(sqlTable: ParsedSQLTable): Table {
  const table: Table = {
    table_id: `table_${Date.now()}_${Math.random()}`,
    name: sqlTable.name,
    description: `Imported from SQL`,
    columns: [],
    relationships: [],
  };

  // Convert columns with proper foreign key reference information
  for (const sqlColumn of sqlTable.columns) {
    // Find if this column has a foreign key constraint
    const foreignKey = sqlTable.foreignKeys.find(
      (fk) => fk.column === sqlColumn.name
    );

    const column: Column = {
      column_id: `col_${Date.now()}_${Math.random()}`,
      name: sqlColumn.name,
      type: sqlColumn.type as ColumnType,
      description: "",
      nullable: sqlColumn.nullable,
      mandatory: !sqlColumn.nullable,
      default_value: sqlColumn.defaultValue,
      constraints: {
        primary_key: sqlColumn.primaryKey,
        foreign_key: Boolean(foreignKey),
        unique: sqlColumn.unique,
      },
      // FIXED: Foreign key references are handled through relationships, not column properties
    };
    table.columns.push(column);
  }

  return table;
}

/**
 * Normalize constraint actions to match our type definitions
 */
function normalizeConstraintAction(
  action?: string
): "CASCADE" | "SET NULL" | "RESTRICT" | "NO ACTION" | undefined {
  if (!action) return undefined;

  const normalized = action.toUpperCase();
  switch (normalized) {
    case "CASCADE":
      return "CASCADE";
    case "SET NULL":
      return "SET NULL";
    case "RESTRICT":
      return "RESTRICT";
    case "NO ACTION":
      return "NO ACTION";
    default:
      return "RESTRICT"; // Default fallback
  }
}

/**
 * Create relationships from foreign key constraints
 */
function createRelationshipsFromForeignKeys(
  tables: Table[],
  sqlTables: ParsedSQLTable[]
): void {
  console.log("Creating relationships from foreign keys...");

  for (let i = 0; i < tables.length; i++) {
    const table = tables[i];
    const sqlTable = sqlTables[i];

    console.log(
      `Table ${table.name}: Found ${sqlTable.foreignKeys.length} foreign keys`
    );

    for (const foreignKey of sqlTable.foreignKeys) {
      console.log(
        `Processing FK: ${foreignKey.column} -> ${foreignKey.referencedTable}.${foreignKey.referencedColumn}`
      );

      const fromColumn = table.columns.find(
        (c) => c.name === foreignKey.column
      );
      const toTable = tables.find((t) => t.name === foreignKey.referencedTable);
      const toColumn = toTable?.columns.find(
        (c) => c.name === foreignKey.referencedColumn
      );

      console.log(
        `FK Resolution: fromColumn=${fromColumn?.name}, toTable=${toTable?.name}, toColumn=${toColumn?.name}`
      );

      if (fromColumn && toTable && toColumn) {
        const relationship: Relationship = {
          relationship_id: `rel_${Date.now()}_${Math.random()}`,
          name: foreignKey.name,
          type: "many-to-one", // Default relationship type for foreign keys
          from_column_id: fromColumn.column_id,
          to_table_id: toTable.table_id,
          to_column_id: toColumn.column_id,
          on_delete: normalizeConstraintAction(foreignKey.onDelete),
          on_update: normalizeConstraintAction(foreignKey.onUpdate),
        };

        table.relationships = table.relationships || [];
        table.relationships.push(relationship);
        console.log(
          `Created relationship: ${table.name}.${fromColumn.name} -> ${toTable.name}.${toColumn.name}`
        );
      } else {
        console.warn(
          `Failed to create relationship for FK: ${foreignKey.column} -> ${foreignKey.referencedTable}.${foreignKey.referencedColumn}`
        );
      }
    }
  }

  const totalRelationships = tables.reduce(
    (acc, table) => acc + (table.relationships?.length || 0),
    0
  );
  console.log(`Total relationships created: ${totalRelationships}`);
}

/**
 * Import table from CSV content
 */
export function importTableFromCSV(
  csvContent: string,
  tableName: string
): TableImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  try {
    const parsedData = parseCSVContent(csvContent);

    if (parsedData.headers.length === 0) {
      return {
        success: false,
        errors: ["No headers found in CSV file"],
        warnings: [],
      };
    }

    if (parsedData.rows.length === 0) {
      return {
        success: false,
        errors: ["No data rows found in CSV file"],
        warnings: [],
      };
    }

    // Create table from CSV data
    const table = createTableFromCSV(parsedData, tableName);

    return {
      success: true,
      table,
      errors,
      warnings,
    };
  } catch (error) {
    return {
      success: false,
      errors: [`CSV parsing error: ${error}`],
      warnings: [],
    };
  }
}

/**
 * Parse CSV content into structured data
 */
export function parseCSVContent(csvContent: string): ParsedCSVData {
  const lines = csvContent.trim().split("\n");

  if (lines.length === 0) {
    throw new Error("Empty CSV content");
  }

  // Parse first line as headers
  const headers = parseCSVLine(lines[0]);

  // Parse remaining lines as data rows
  const rows: string[][] = [];
  for (let i = 1; i < lines.length; i++) {
    const row = parseCSVLine(lines[i]);
    if (row.length > 0) {
      // Skip empty rows
      rows.push(row);
    }
  }

  // Infer column types from data
  const columnTypes = inferColumnTypes(headers, rows);

  return {
    headers,
    rows,
    columnTypes,
  };
}

/**
 * Parse a single CSV line, handling quoted fields
 */
function parseCSVLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;
  let i = 0;

  while (i < line.length) {
    const char = line[i];

    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        // Escaped quote
        current += '"';
        i += 2;
        continue;
      } else {
        // Toggle quote state
        inQuotes = !inQuotes;
        i++;
        continue;
      }
    }

    if (!inQuotes && char === ",") {
      // Field separator
      result.push(current.trim());
      current = "";
      i++;
      continue;
    }

    current += char;
    i++;
  }

  // Add final field
  result.push(current.trim());

  return result;
}

/**
 * Infer column types from CSV data
 */
function inferColumnTypes(
  headers: string[],
  rows: string[][]
): ColumnTypeInference[] {
  const columnTypes: ColumnTypeInference[] = [];

  for (let colIndex = 0; colIndex < headers.length; colIndex++) {
    const columnName = headers[colIndex];
    const values = rows
      .map((row) => row[colIndex] || "")
      .filter((val) => val.length > 0) // Filter out empty values
      .slice(0, 10); // Take first 10 non-empty values for inference

    if (values.length === 0) {
      // All values are empty
      columnTypes.push({
        columnName,
        inferredType: "string",
        confidence: 0,
        samples: [],
        nullable: true,
        suggestedAsPrimaryKey: false,
      });
      continue;
    }

    const typeScores = {
      integer: 0,
      float: 0,
      boolean: 0,
      date: 0,
      datetime: 0,
      string: 0,
    };

    // Test each value against different types
    for (const value of values) {
      if (isInteger(value)) typeScores.integer++;
      else if (isFloat(value)) typeScores.float++;
      else if (isBoolean(value)) typeScores.boolean++;
      else if (isDate(value)) typeScores.date++;
      else if (isDateTime(value)) typeScores.datetime++;
      else typeScores.string++;
    }

    // Determine best type
    let inferredType: ColumnType = "string";
    let confidence = 0;

    const totalValues = values.length;
    if (typeScores.integer === totalValues) {
      inferredType = "integer";
      confidence = 1.0;
    } else if (
      typeScores.float + typeScores.integer === totalValues &&
      typeScores.float > 0
    ) {
      inferredType = "float";
      confidence = 1.0;
    } else if (typeScores.boolean === totalValues) {
      inferredType = "boolean";
      confidence = 1.0;
    } else if (typeScores.datetime === totalValues) {
      inferredType = "datetime";
      confidence = 1.0;
    } else if (typeScores.date === totalValues) {
      inferredType = "date";
      confidence = 1.0;
    } else {
      // Mixed types or mostly strings
      inferredType = "string";
      confidence = typeScores.string / totalValues;
    }

    // Check if this could be a primary key
    const suggestedAsPrimaryKey = isPotentialPrimaryKey(
      columnName,
      values,
      inferredType
    );

    // Check if column is nullable (has empty values in the original data)
    const allRowValues = rows.map((row) => row[colIndex] || "");
    const nullable = allRowValues.some((val) => val.length === 0);

    columnTypes.push({
      columnName,
      inferredType,
      confidence,
      samples: values.slice(0, 5), // Keep first 5 samples for preview
      nullable,
      suggestedAsPrimaryKey,
    });
  }

  return columnTypes;
}

/**
 * Check if value represents an integer
 */
function isInteger(value: string): boolean {
  return /^-?\d+$/.test(value.trim());
}

/**
 * Check if value represents a float
 */
function isFloat(value: string): boolean {
  return /^-?\d*\.?\d+$/.test(value.trim()) && value.includes(".");
}

/**
 * Check if value represents a boolean
 */
function isBoolean(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return ["true", "false", "yes", "no", "1", "0", "y", "n"].includes(
    normalized
  );
}

/**
 * Check if value represents a date
 */
function isDate(value: string): boolean {
  const datePatterns = [
    /^\d{4}-\d{2}-\d{2}$/, // YYYY-MM-DD
    /^\d{2}\/\d{2}\/\d{4}$/, // MM/DD/YYYY
    /^\d{2}-\d{2}-\d{4}$/, // MM-DD-YYYY
    /^\d{1,2}\/\d{1,2}\/\d{4}$/, // M/D/YYYY
  ];

  return datePatterns.some((pattern) => pattern.test(value.trim()));
}

/**
 * Check if value represents a datetime
 */
function isDateTime(value: string): boolean {
  const datetimePatterns = [
    /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, // YYYY-MM-DD HH:MM:SS
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/, // ISO format
    /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}:\d{2}$/, // MM/DD/YYYY HH:MM:SS
  ];

  return datetimePatterns.some((pattern) => pattern.test(value.trim()));
}

/**
 * Check if column could be a primary key
 */
function isPotentialPrimaryKey(
  columnName: string,
  values: string[],
  type: ColumnType
): boolean {
  const nameIndicators = ["id", "_id", "pk", "key"].some((indicator) =>
    columnName.toLowerCase().includes(indicator)
  );

  if (!nameIndicators) return false;

  // Check if values are unique and non-empty
  const uniqueValues = new Set(values.filter((v) => v.length > 0));
  const allUnique = uniqueValues.size === values.length;

  // For integers, check if they look like sequential IDs
  if (type === "integer" && allUnique) {
    const numericValues = values
      .map((v) => parseInt(v, 10))
      .sort((a, b) => a - b);
    const isSequential = numericValues.every(
      (val, idx) => idx === 0 || val === numericValues[idx - 1] + 1
    );
    return isSequential || allUnique;
  }

  return allUnique && type !== "string"; // Prefer non-string types for primary keys
}

/**
 * Create a table from parsed CSV data
 */
function createTableFromCSV(csvData: ParsedCSVData, tableName: string): Table {
  const table: Table = {
    table_id: `table_${Date.now()}_${Math.random()}`,
    name: tableName,
    description: `Imported from CSV with ${csvData.rows.length} rows`,
    columns: [],
    relationships: [],
  };

  // Create columns from CSV data
  for (const columnType of csvData.columnTypes) {
    const column: Column = {
      column_id: `col_${Date.now()}_${Math.random()}`,
      name: columnType.columnName,
      type: columnType.inferredType,
      description: `Inferred as ${columnType.inferredType} (${Math.round(
        columnType.confidence * 100
      )}% confidence)`,
      nullable: columnType.nullable,
      mandatory: !columnType.nullable,
      constraints: {
        primary_key: columnType.suggestedAsPrimaryKey,
        foreign_key: false,
        unique: columnType.suggestedAsPrimaryKey,
      },
    };

    table.columns.push(column);
  }

  // Ensure table has a primary key
  return ensureTableHasPrimaryKey(table);
}

/**
 * Create a table from parsed CSV data WITHOUT auto-ensuring primary key
 * Used when user configurations will be applied afterward
 */
export function createTableFromCSVWithoutPK(
  csvData: ParsedCSVData,
  tableName: string
): Table {
  const table: Table = {
    table_id: `table_${Date.now()}_${Math.random()}`,
    name: tableName,
    description: `Imported from CSV with ${csvData.rows.length} rows`,
    columns: [],
    relationships: [],
  };

  // Create columns from CSV data
  for (const columnType of csvData.columnTypes) {
    const column: Column = {
      column_id: `col_${Date.now()}_${Math.random()}`,
      name: columnType.columnName,
      type: columnType.inferredType,
      description: `Inferred as ${columnType.inferredType} (${Math.round(
        columnType.confidence * 100
      )}% confidence)`,
      nullable: columnType.nullable,
      mandatory: !columnType.nullable,
      constraints: {
        primary_key: columnType.suggestedAsPrimaryKey,
        foreign_key: false,
        unique: columnType.suggestedAsPrimaryKey,
      },
    };

    table.columns.push(column);
  }

  // DON'T automatically ensure primary key - let caller handle it
  return table;
}

/**
 * Utility function to ensure a table has at least one primary key column
 */
export function ensureTableHasPrimaryKey(table: Table): Table {
  const hasPrimaryKey = table.columns.some(
    (col) => col.constraints.primary_key
  );

  if (!hasPrimaryKey) {
    // Create an auto-incrementing ID column
    const idColumn: Column = {
      column_id: `col_${Date.now()}_${Math.random()}`,
      name: "id",
      type: "integer",
      description: "Auto-generated primary key",
      nullable: false,
      mandatory: true,
      constraints: {
        primary_key: true,
        foreign_key: false,
        unique: true,
        auto_increment: true,
        not_null: true,
      },
    };

    // Add the ID column as the first column
    table.columns.unshift(idColumn);
  }

  return table;
}

/**
 * Check if a table has a primary key
 */
export function tableHasPrimaryKey(table: Table): boolean {
  return table.columns.some((col) => col.constraints.primary_key);
}

/**
 * Create an auto-incrementing ID column
 */
export function createAutoIncrementIdColumn(): Column {
  return {
    column_id: `col_${Date.now()}_${Math.random()}`,
    name: "id",
    type: "integer",
    description: "Auto-generated primary key",
    nullable: false,
    mandatory: true,
    constraints: {
      primary_key: true,
      foreign_key: false,
      unique: true,
      auto_increment: true,
      not_null: true,
    },
  };
}
