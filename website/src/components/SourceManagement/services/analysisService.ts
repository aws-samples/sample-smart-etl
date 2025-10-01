import { v4 as uuidv4 } from "uuid";
import { sourceDataService } from "../../../services/sourceDataService";
import {
  AnalysisResult,
  FileVersion,
  Iteration,
  PreprocessingRule,
  SourceFile,
} from "../../../types/source";

// Helper function to simulate API delay
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const analysisService = {
  // Upload a file
  uploadFile: async (file: File, migrationId: string): Promise<SourceFile> => {
    // Use the real sourceDataService to upload to S3
    const uploadedFile = await sourceDataService.uploadFile(migrationId, file);

    return {
      file_id: uploadedFile.file_id,
      file_name: uploadedFile.file_name,
      file_path: uploadedFile.file_path,
      file_size: uploadedFile.file_size,
      status: uploadedFile.status as
        | "uploaded"
        | "analyzing"
        | "analyzed"
        | "processing"
        | "processed"
        | "error",
    };
  },

  // Suggest preprocessing rules based on analysis results
  suggestRules: async (
    analysis: AnalysisResult
  ): Promise<PreprocessingRule[]> => {
    await delay(1000); // Simulate API delay

    const suggestedRules: PreprocessingRule[] = [];

    analysis.analysis.columns.forEach((column) => {
      column.quality_issues.forEach((issue) => {
        let rule: PreprocessingRule | null = null;

        if (issue.issue_type === "null_values") {
          // Suggest null replacement rule
          if (column.data_type === "string") {
            rule = {
              rule_id: `rule-${uuidv4()}`,
              rule_type: "null_replacement",
              rule_description: `Replace null values in ${column.name} with empty string`,
              column_target: column.name,
              parameters: {
                new_value: "",
              },
              enabled: true,
            };
          } else if (column.data_type === "number") {
            rule = {
              rule_id: `rule-${uuidv4()}`,
              rule_type: "null_replacement",
              rule_description: `Replace null values in ${column.name} with 0`,
              column_target: column.name,
              parameters: {
                new_value: 0,
              },
              enabled: true,
            };
          }
        } else if (issue.issue_type === "inconsistent_format") {
          // Suggest text cleaning rule
          rule = {
            rule_id: `rule-${uuidv4()}`,
            rule_type: "text_cleaning",
            rule_description: `Standardize case in ${column.name} to lowercase`,
            column_target: column.name,
            parameters: {
              operation: "lowercase",
            },
            enabled: true,
          };
        } else if (
          issue.issue_type === "invalid_format" &&
          column.name.toLowerCase().includes("email")
        ) {
          // Suggest function-based rule for email validation
          rule = {
            rule_id: `rule-${uuidv4()}`,
            rule_type: "function_based",
            rule_description: `Validate and clean email addresses in ${column.name}`,
            column_target: column.name,
            parameters: {
              function_name: "clean_email",
              function_code: `
def clean_email(row_data, column_params):
    email = row_data.get(column_params[0], "")
    if not email or not isinstance(email, str):
        return {"email": None}
    
    # Basic cleaning
    email = email.strip().lower()
    
    # Validate with regex
    import re
    if re.match(r'^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$', email):
        return {column_params[0]: email}
    else:
        return {column_params[0]: None}
`,
              column_parameters: [column.name],
              target_columns: [column.name],
            },
            enabled: true,
          };
        } else if (issue.issue_type === "outliers") {
          // Suggest function-based rule for outlier handling
          const statistics = column.statistics;
          rule = {
            rule_id: `rule-${uuidv4()}`,
            rule_type: "function_based",
            rule_description: `Handle outliers in ${column.name} using IQR method`,
            column_target: column.name,
            parameters: {
              function_name: "handle_outliers",
              function_code: `
def handle_outliers(row_data, column_params):
    value = row_data.get(column_params[0])
    if value is None:
        return {column_params[0]: None}
    
    # These values should be calculated from the dataset and stored
    lower_bound = ${statistics.min || 0}  # Replace with actual value
    upper_bound = ${statistics.max || 100}  # Replace with actual value
    
    if value < lower_bound:
        return {column_params[0]: lower_bound}
    elif value > upper_bound:
        return {column_params[0]: upper_bound}
    else:
        return {column_params[0]: value}
`,
              column_parameters: [column.name],
              target_columns: [column.name],
            },
            enabled: true,
          };
        }

        if (rule) {
          suggestedRules.push(rule);
        }
      });
    });

    return suggestedRules;
  },

  // Apply preprocessing rules to create a new version
  applyRules: async (
    file: File,
    fileId: string,
    rules: PreprocessingRule[]
  ): Promise<FileVersion> => {
    await delay(2000); // Simulate API delay

    // In a real application, this would send the rules to a backend service
    // For this demo, we'll create a mock processed version of the file
    const versionId = `v${Date.now()}`;
    const timestamp = new Date().toISOString();

    // Create a mock processed file with the same data
    // In a real app, this would be the result of applying the rules
    const mockProcessedData = URL.createObjectURL(file);

    const version: FileVersion = {
      version_id: versionId,
      file_path: mockProcessedData, // Use the original file for demo purposes
      created_at: timestamp,
      applied_rules: rules.filter((r) => r.enabled).map((r) => r.rule_id),
      quality_score: 85 + Math.random() * 10, // Mock quality score improvement
    };

    return version;
  },

  // Start a new iteration
  startIteration: async (analysis: AnalysisResult): Promise<Iteration> => {
    await delay(1000); // Simulate API delay

    const suggestedRules = await analysisService.suggestRules(analysis);

    const iteration: Iteration = {
      iteration_id: `iter-${uuidv4()}`,
      created_at: new Date().toISOString(),
      analysis,
      suggested_rules: suggestedRules,
    };

    return iteration;
  },
};

export default analysisService;
