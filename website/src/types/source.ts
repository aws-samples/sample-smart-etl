// File and Analysis Types
export interface SourceFile {
  file_id: string;
  file_name: string;
  file_path: string;
  file_size: number;
  status:
    | "uploaded"
    | "analyzing"
    | "analyzed"
    | "processing"
    | "processed"
    | "reprocessing"
    | "error";
}

export interface ColumnStatistics {
  min?: number | string;
  max?: number | string;
  mean?: number;
  median?: number;
  min_length?: number;
  max_length?: number;
  avg_length?: number;
}

export interface QualityIssue {
  issue_type:
    | "null_values"
    | "inconsistent_format"
    | "invalid_format"
    | "outliers";
  description: string;
  severity: "high" | "medium" | "low";
  affected_rows: number;
  sample_values: any[];
}

export interface ColumnAnalysis {
  column_id: string;
  name: string;
  data_type: "string" | "number" | "date" | "boolean";
  null_count: number;
  unique_count: number;
  statistics: ColumnStatistics;
  quality_issues: QualityIssue[];
}

export interface DataQuality {
  completeness: number;
  consistency: number;
  accuracy: number;
  overall_score: number;
}

export interface AnalysisResult {
  file_id: string;
  file_name: string;
  analysis: {
    row_count: number;
    column_count: number;
    columns: ColumnAnalysis[];
    sample_data?: any[];
    processed_sample?: any[];
    data_quality: DataQuality;
  };
}

// Preprocessing Rule Types
export interface BaseRule {
  rule_id: string;
  rule_type:
    | "null_replacement"
    | "data_conversion"
    | "text_cleaning"
    | "function_based";
  rule_description: string;
  column_target: string | null;
  enabled: boolean;
  parameters: any; // Base parameters type
}

export interface NullReplacementRule extends BaseRule {
  rule_type: "null_replacement";
  parameters: {
    new_value: any;
  };
}

export interface DataConversionRule extends BaseRule {
  rule_type: "data_conversion";
  parameters: {
    data_type: "integer" | "float" | "string" | "date" | "boolean";
  };
}

export interface TextCleaningRule extends BaseRule {
  rule_type: "text_cleaning";
  parameters: {
    operation: "lowercase" | "uppercase" | "strip" | "remove_special_chars";
    pattern?: string;
  };
}

export interface FunctionBasedRule extends BaseRule {
  rule_type: "function_based";
  parameters: {
    function_name: string;
    function_code: string;
    column_parameters: string[];
    target_columns: string[];
  };
}

export type PreprocessingRule =
  | NullReplacementRule
  | DataConversionRule
  | TextCleaningRule
  | FunctionBasedRule;

// Version Types
export interface FileVersion {
  version_id: string;
  file_path: string;
  created_at: string;
  applied_rules: string[];
  quality_score: number;
}

// Iteration Types
export interface Iteration {
  iteration_id: string;
  created_at: string;
  analysis: AnalysisResult;
  suggested_rules: PreprocessingRule[];
}

// API Response Types
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}
