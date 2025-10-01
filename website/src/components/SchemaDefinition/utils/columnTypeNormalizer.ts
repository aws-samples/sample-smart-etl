import { ColumnType } from "../../../types/schema";

/**
 * Normalize column types to backend-supported types
 * This matches the normalization used in the SQL import functionality
 */
export function normalizeColumnType(inputType: string): ColumnType {
  const type = inputType.toLowerCase().replace(/\([^)]*\)/, "");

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
