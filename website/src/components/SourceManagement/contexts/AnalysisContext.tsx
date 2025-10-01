import React, { createContext, ReactNode, useContext, useReducer } from "react";
import {
  AnalysisResult,
  FileVersion,
  Iteration,
  PreprocessingRule,
  SourceFile,
} from "../../../types/source";

// Define the state type
interface AnalysisState {
  sourceFiles: SourceFile[];
  currentFileId: string | null;
  analysisResults: Record<string, AnalysisResult>;
  preprocessingRules: Record<string, PreprocessingRule[]>;
  fileVersions: Record<string, FileVersion[]>;
  iterations: Record<string, Iteration[]>;
  rulesModified: Record<string, boolean>;
  currentStep: number;
  loading: boolean;
  error: string | null;
}

// Define the action types
type AnalysisAction =
  | { type: "SET_SOURCE_FILES"; payload: SourceFile[] }
  | { type: "CLEAR_SOURCE_FILES" }
  | { type: "ADD_SOURCE_FILE"; payload: SourceFile }
  | {
      type: "UPDATE_FILE_STATUS";
      payload: { file_id: string; status: SourceFile["status"] };
    }
  | { type: "SET_CURRENT_FILE"; payload: string }
  | {
      type: "SET_ANALYSIS_RESULTS";
      payload: { file_id: string; results: AnalysisResult };
    }
  | {
      type: "SET_PREPROCESSING_RULES";
      payload: { file_id: string; rules: PreprocessingRule[] };
    }
  | {
      type: "ADD_PREPROCESSING_RULE";
      payload: { file_id: string; rule: PreprocessingRule };
    }
  | {
      type: "UPDATE_PREPROCESSING_RULE";
      payload: {
        file_id: string;
        rule_id: string;
        updates: Partial<PreprocessingRule>;
      };
    }
  | {
      type: "REMOVE_PREPROCESSING_RULE";
      payload: { file_id: string; rule_id: string };
    }
  | {
      type: "ADD_FILE_VERSION";
      payload: { file_id: string; version: FileVersion };
    }
  | {
      type: "SET_CURRENT_VERSION";
      payload: { file_id: string; version_id: string };
    }
  | {
      type: "ADD_ITERATION";
      payload: { file_id: string; iteration: Iteration };
    }
  | {
      type: "SET_RULES_MODIFIED";
      payload: { file_id: string; modified: boolean };
    }
  | { type: "SET_CURRENT_STEP"; payload: number }
  | { type: "SET_LOADING"; payload: boolean }
  | { type: "SET_ERROR"; payload: string | null };

// Define the initial state
const initialState: AnalysisState = {
  sourceFiles: [],
  currentFileId: null,
  analysisResults: {},
  preprocessingRules: {},
  fileVersions: {},
  iterations: {},
  rulesModified: {},
  currentStep: 1,
  loading: false,
  error: null,
};

// Create the reducer function
const analysisReducer = (
  state: AnalysisState,
  action: AnalysisAction
): AnalysisState => {
  switch (action.type) {
    case "SET_SOURCE_FILES":
      return { ...state, sourceFiles: action.payload };

    case "CLEAR_SOURCE_FILES":
      return { ...state, sourceFiles: [], currentFileId: null };

    case "ADD_SOURCE_FILE":
      // Check if file already exists to prevent duplicates
      const fileExists = state.sourceFiles.some(
        (file) => file.file_id === action.payload.file_id
      );
      if (fileExists) {
        return state;
      }
      return {
        ...state,
        sourceFiles: [...state.sourceFiles, action.payload],
        currentFileId: state.currentFileId || action.payload.file_id,
      };

    case "UPDATE_FILE_STATUS":
      return {
        ...state,
        sourceFiles: state.sourceFiles.map((file) =>
          file.file_id === action.payload.file_id
            ? { ...file, status: action.payload.status }
            : file
        ),
      };

    case "SET_CURRENT_FILE":
      return { ...state, currentFileId: action.payload };

    case "SET_ANALYSIS_RESULTS":
      return {
        ...state,
        analysisResults: {
          ...state.analysisResults,
          [action.payload.file_id]: action.payload.results,
        },
      };

    case "SET_PREPROCESSING_RULES":
      return {
        ...state,
        preprocessingRules: {
          ...state.preprocessingRules,
          [action.payload.file_id]: action.payload.rules,
        },
      };

    case "ADD_PREPROCESSING_RULE":
      return {
        ...state,
        preprocessingRules: {
          ...state.preprocessingRules,
          [action.payload.file_id]: [
            ...(state.preprocessingRules[action.payload.file_id] || []),
            action.payload.rule,
          ],
        },
        rulesModified: {
          ...state.rulesModified,
          [action.payload.file_id]: true,
        },
      };

    case "UPDATE_PREPROCESSING_RULE":
      return {
        ...state,
        preprocessingRules: {
          ...state.preprocessingRules,
          [action.payload.file_id]: (
            state.preprocessingRules[action.payload.file_id] || []
          ).map((rule) =>
            rule.rule_id === action.payload.rule_id
              ? ({ ...rule, ...action.payload.updates } as PreprocessingRule)
              : rule
          ),
        },
        rulesModified: {
          ...state.rulesModified,
          [action.payload.file_id]: true,
        },
      };

    case "REMOVE_PREPROCESSING_RULE":
      return {
        ...state,
        preprocessingRules: {
          ...state.preprocessingRules,
          [action.payload.file_id]: (
            state.preprocessingRules[action.payload.file_id] || []
          ).filter((rule) => rule.rule_id !== action.payload.rule_id),
        },
        rulesModified: {
          ...state.rulesModified,
          [action.payload.file_id]: true,
        },
      };

    case "ADD_FILE_VERSION":
      return {
        ...state,
        fileVersions: {
          ...state.fileVersions,
          [action.payload.file_id]: [
            ...(state.fileVersions[action.payload.file_id] || []),
            action.payload.version,
          ],
        },
      };

    case "ADD_ITERATION":
      return {
        ...state,
        iterations: {
          ...state.iterations,
          [action.payload.file_id]: [
            ...(state.iterations[action.payload.file_id] || []),
            action.payload.iteration,
          ],
        },
      };

    case "SET_RULES_MODIFIED":
      return {
        ...state,
        rulesModified: {
          ...state.rulesModified,
          [action.payload.file_id]: action.payload.modified,
        },
      };

    case "SET_CURRENT_STEP":
      return { ...state, currentStep: action.payload };

    case "SET_LOADING":
      return { ...state, loading: action.payload };

    case "SET_ERROR":
      return { ...state, error: action.payload };

    default:
      return state;
  }
};

// Create the context
interface AnalysisContextType {
  state: AnalysisState;
  dispatch: React.Dispatch<AnalysisAction>;
}

const AnalysisContext = createContext<AnalysisContextType | undefined>(
  undefined
);

// Create the provider component
interface AnalysisProviderProps {
  children: ReactNode;
}

export const AnalysisProvider: React.FC<AnalysisProviderProps> = ({
  children,
}) => {
  const [state, dispatch] = useReducer(analysisReducer, initialState);

  return (
    <AnalysisContext.Provider value={{ state, dispatch }}>
      {children}
    </AnalysisContext.Provider>
  );
};

// Create a custom hook to use the context
export const useAnalysis = (): AnalysisContextType => {
  const context = useContext(AnalysisContext);
  if (context === undefined) {
    throw new Error("useAnalysis must be used within an AnalysisProvider");
  }
  return context;
};
