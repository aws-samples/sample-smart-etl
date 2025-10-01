// Schema Definition Types
export interface Schema {
  schema_id: string;
  name: string;
  description?: string;
  created_at: string;
  updated_at: string;
  table_count: number;
  processing_order_set: boolean;
  tables: Table[];
  processing_order?: string[];
}

export interface Table {
  table_id: string;
  name: string;
  description?: string;
  columns: Column[];
  relationships?: Relationship[];
  constraints?: TableConstraints;
  position?: Position; // For visual positioning
}

export interface Column {
  column_id: string;
  name: string;
  type: ColumnType;
  display_type?: string; // Original/display type (e.g., 'varchar') before normalization
  description?: string;
  nullable: boolean;
  mandatory: boolean;
  default_value?: any;
  constraints: ColumnConstraints;
}

export interface ColumnConstraints {
  primary_key: boolean;
  foreign_key: boolean;
  unique: boolean;
  not_null?: boolean;
  min_value?: number;
  max_value?: number;
  pattern?: string;
  auto_increment?: boolean;
  precision?: number; // For decimal types
  scale?: number; // For decimal types
  length?: number; // For string types
  enum_values?: string[]; // For enum types
}

export interface TableConstraints {
  require_primary_key: boolean;
  allow_duplicates: boolean;
  engine?: string; // MySQL engine (InnoDB, MyISAM)
  charset?: string;
  collation?: string;
  comment?: string;
}

export interface Relationship {
  relationship_id: string;
  name?: string;
  type: RelationshipType;
  from_column_id: string;
  to_table_id: string;
  to_column_id: string;
  foreign_key_reference?: ForeignKeyReference;
  on_delete?: "CASCADE" | "SET NULL" | "RESTRICT" | "NO ACTION";
  on_update?: "CASCADE" | "SET NULL" | "RESTRICT" | "NO ACTION";
}

export interface ForeignKeyReference {
  referenced_table_id: string;
  referenced_column_id: string;
}

export interface Position {
  x: number;
  y: number;
}

// Enums
export type ColumnType =
  | "string"
  | "varchar"
  | "char"
  | "text"
  | "mediumtext"
  | "longtext"
  | "integer"
  | "int"
  | "bigint"
  | "smallint"
  | "tinyint"
  | "float"
  | "double"
  | "decimal"
  | "boolean"
  | "tinyint(1)"
  | "date"
  | "datetime"
  | "timestamp"
  | "time"
  | "enum"
  | "json"
  | "blob"
  | "mediumblob"
  | "longblob";

export type RelationshipType =
  | "one-to-one"
  | "one-to-many"
  | "many-to-one"
  | "many-to-many";

// API Request/Response Types
export interface CreateSchemaRequest {
  name: string;
  description?: string;
}

export interface UpdateSchemaRequest {
  name?: string;
  description?: string;
  tables?: Table[];
  processing_order?: string[];
  processing_order_set?: boolean;
  table_count?: number;
}

export interface CreateTableRequest {
  name: string;
  description?: string;
  constraints?: Partial<TableConstraints>;
}

export interface CreateColumnRequest {
  name: string;
  type: ColumnType;
  description?: string;
  nullable?: boolean;
  mandatory?: boolean;
  default_value?: any;
  constraints?: Partial<ColumnConstraints>;
}

export interface CreateRelationshipRequest {
  name?: string;
  type: RelationshipType;
  from_table_id: string;
  from_column_id: string;
  to_table_id: string;
  to_column_id: string;
  on_delete?: string;
  on_update?: string;
}

export interface ValidationResponse {
  is_valid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  suggestions: ValidationSuggestion[];
}

export interface ValidationError {
  type: string;
  message: string;
  table_id?: string;
  column_id?: string;
  relationship_id?: string;
}

export interface ValidationWarning {
  type: string;
  message: string;
  table_id?: string;
  column_id?: string;
}

export interface ValidationSuggestion {
  type: string;
  message: string;
  action?: string;
  table_id?: string;
  column_id?: string;
}

// Visual Schema Builder Types
export interface VisualSchema extends Schema {
  tables: VisualTable[];
}

export interface VisualTable extends Table {
  position: Position;
  size?: { width: number; height: number };
  collapsed?: boolean;
}

export interface SchemaExportOptions {
  format: "yaml" | "json";
  include_metadata?: boolean;
  include_positions?: boolean;
}

// React Flow Types
export interface TableNode {
  id: string;
  type: "table";
  position: Position;
  data: {
    table: VisualTable;
    onEdit: (table: VisualTable) => void;
    onDelete: (tableId: string) => void;
    onAddColumn: (tableId: string) => void;
    onEditColumn: (tableId: string, column: Column) => void;
    onDeleteColumn: (tableId: string, columnId: string) => void;
  };
}

export interface RelationshipEdge {
  id: string;
  type: "relationship";
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
  data: {
    relationship: Relationship;
    onEdit: (relationship: Relationship) => void;
    onDelete: (relationshipId: string) => void;
  };
}

// Processing Order Types
export interface ProcessingOrderNode {
  id: string;
  position: Position;
  data: {
    table: Table;
    order: number;
    dependencies: string[];
  };
}

// Import/Export Types
export interface ImportedSchema {
  schema: Schema;
  conflicts?: ImportConflict[];
  warnings?: string[];
}

export interface ImportConflict {
  type: "table_exists" | "column_exists" | "relationship_exists";
  message: string;
  existing_item: any;
  imported_item: any;
  resolution?: "skip" | "overwrite" | "merge";
}

// MySQL Specific Types (from the sample SQL file)
export interface MySQLColumn extends Column {
  mysql_type?: string; // Original MySQL type string
  character_set?: string;
  collation?: string;
  extra?: string; // AUTO_INCREMENT, ON UPDATE CURRENT_TIMESTAMP, etc.
  key?: "PRI" | "UNI" | "MUL" | "FOR" | ""; // Key indicators
  comment?: string;
}

export interface MySQLTable extends Table {
  engine?: "InnoDB" | "MyISAM" | "MEMORY";
  charset?: string;
  collation?: string;
  auto_increment?: number;
  comment?: string;
  row_format?: string;
  key_block_size?: number;
}

// API Health Check Type
export interface ApiHealthResponse {
  status: string;
  service: string;
  auth: {
    bypass_auth: boolean;
    stage: string;
    cognito_configured: boolean;
    region: string;
  };
}

// S3 File Management Types
export interface S3FileListResponse {
  files: S3FileInfo[];
}
export interface S3FileInfo {
  name: string;
  size: number;
  lastModified: string;
  executionId?: string; // Optional execution ID extracted from S3 path
}
export interface S3FileDownloadResponse {
  downloadUrl: string;
}
// ETL Job Types - Database configuration is handled automatically by backend
export interface ETLJobRequest {
  s3Path?: string;
  migrationId?: string;
  schemaId?: string;
  selectedFiles?: string[];
}

export interface ETLJobResponse {
  jobId: string;
  status: string;
}
export interface ETLJobStatusResponse {
  jobId: string;
  status: string;
  progress?: number;
  message?: string;
}
