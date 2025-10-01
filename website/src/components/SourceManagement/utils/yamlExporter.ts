import { saveAs } from "file-saver";
import yaml from "js-yaml";
import {
  AnalysisResult,
  PreprocessingRule,
  SourceFile,
} from "../../../types/source";

/**
 * Generates a YAML configuration for ETL workflow based on analysis results and preprocessing rules
 * following the structure specified in genai_etl_design_document.md
 */
export const generateYamlConfig = (
  sourceFiles: SourceFile[],
  analysisResults: Record<string, AnalysisResult>,
  preprocessingRules: Record<string, PreprocessingRule[]>
): string => {
  // Create the base configuration object following the design document structure
  const config: any = {
    etl_config: {
      version: "1.0",
      created_at: new Date().toISOString(),
      source_analysis: {
        files: [],
      },
      preprocessing: {
        rules_by_file: {},
      },
    },
  };

  // Add source files and their analysis results
  sourceFiles.forEach((sourceFile) => {
    const fileId = sourceFile.file_id;
    const analysis = analysisResults[fileId];

    if (analysis) {
      // Add file analysis
      config.etl_config.source_analysis.files.push({
        file_id: fileId,
        file_name: sourceFile.file_name,
        file_path: sourceFile.file_path,
        analysis: {
          row_count: analysis.analysis.row_count,
          column_count: analysis.analysis.column_count,
          quality_metrics: {
            completeness: analysis.analysis.data_quality.completeness,
            consistency: analysis.analysis.data_quality.consistency,
            accuracy: analysis.analysis.data_quality.accuracy,
            overall_score: analysis.analysis.data_quality.overall_score,
          },
          columns: analysis.analysis.columns.map((column) => ({
            column_id: column.column_id,
            name: column.name,
            data_type: column.data_type,
            statistics: column.statistics,
            quality_issues: column.quality_issues.map((issue) => ({
              issue_type: issue.issue_type,
              description: issue.description,
              severity: issue.severity,
              affected_rows: issue.affected_rows,
            })),
          })),
        },
      });

      // Add preprocessing rules for this file
      const rules = preprocessingRules[fileId] || [];
      if (rules.length > 0) {
        config.etl_config.preprocessing.rules_by_file[fileId] = rules.map(
          (rule) => {
            const baseRule = {
              rule_id: rule.rule_id,
              rule_type: rule.rule_type,
              description: rule.rule_description,
              target_column: rule.column_target,
              enabled: rule.enabled,
            };

            // Add rule-specific parameters
            switch (rule.rule_type) {
              case "null_replacement":
                return {
                  ...baseRule,
                  parameters: {
                    new_value: rule.parameters.new_value,
                  },
                };
              case "data_conversion":
                return {
                  ...baseRule,
                  parameters: {
                    data_type: rule.parameters.data_type,
                  },
                };
              case "text_cleaning":
                return {
                  ...baseRule,
                  parameters: {
                    operation: rule.parameters.operation,
                    pattern: rule.parameters.pattern,
                  },
                };
              case "function_based":
                return {
                  ...baseRule,
                  parameters: {
                    function_name: rule.parameters.function_name,
                    function_code: rule.parameters.function_code,
                    column_parameters: rule.parameters.column_parameters,
                    target_columns: rule.parameters.target_columns,
                  },
                };
              default:
                return baseRule;
            }
          }
        );
      } else {
        // If no rules defined, include an empty array and a flag indicating preprocessing was skipped
        config.etl_config.preprocessing.rules_by_file[fileId] = [];

        // Check if the file has been processed (which means preprocessing was explicitly skipped)
        const sourceFile = sourceFiles.find((f) => f.file_id === fileId);
        if (sourceFile && sourceFile.status === "processed") {
          // Add a metadata flag indicating preprocessing was skipped
          if (!config.etl_config.preprocessing.metadata) {
            config.etl_config.preprocessing.metadata = {};
          }
          config.etl_config.preprocessing.metadata[fileId] = {
            preprocessing_skipped: true,
            reason: "Data already meets quality standards",
          };
        }
      }
    }
  });

  // Convert to YAML
  return yaml.dump(config, { indent: 2 });
};

/**
 * Exports the YAML configuration for all files to a single file
 */
export const exportYamlConfig = (
  sourceFiles: SourceFile[],
  analysisResults: Record<string, AnalysisResult>,
  preprocessingRules: Record<string, PreprocessingRule[]>
): void => {
  try {
    const yamlConfig = generateYamlConfig(
      sourceFiles,
      analysisResults,
      preprocessingRules
    );
    const blob = new Blob([yamlConfig], { type: "text/yaml;charset=utf-8" });
    saveAs(blob, `etl_config_${new Date().toISOString().slice(0, 10)}.yaml`);
  } catch (error) {
    console.error("Error exporting YAML configuration:", error);
    throw error;
  }
};

// Export the functions
const yamlExporter = {
  generateYamlConfig,
  exportYamlConfig,
};

export default yamlExporter;
