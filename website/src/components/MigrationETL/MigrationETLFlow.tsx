import {
  Alert,
  Box,
  Button,
  Container,
  ContentLayout,
  Header,
  SpaceBetween,
  Spinner,
  Tabs,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { migrationService } from "../../services/migrationService";
import { sourceDataService } from "../../services/sourceDataService";
import MappingGeneration from "../MappingGeneration";
import SourceAnalysisRefinement from "../SourceManagement";
import { useAnalysis } from "../SourceManagement/contexts/AnalysisContext";
import CodeGeneration from "../CodeGeneration";
import CodeExecution from "../CodeExecution";
import { codeGenerationService } from "../../services/codeGenerationService";

const MigrationETLFlow: React.FC = () => {
  const { migrationId } = useParams<{ migrationId: string }>();
  const navigate = useNavigate();
  const { state } = useAnalysis();
  const [migration, setMigration] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Determine active tab based on route
  const getActiveTabFromRoute = () => {
    const path = window.location.pathname;
    if (path.includes("/mapping")) return "mapping";
    if (path.includes("/code-generation")) return "code-generation";
    if (path.includes("/execution")) return "execution";
    return "source-analysis";
  };

  const [activeTabId, setActiveTabId] = useState(getActiveTabFromRoute());
  const [validationScore, setValidationScore] = useState(0);
  const [hasAnalysisSaved, setHasAnalysisSaved] = useState(false);
  const [codeGenerationComplete, setCodeGenerationComplete] = useState(false);
  const [mappingComplete, setMappingComplete] = useState(false);

  useEffect(() => {
    const loadMigration = async () => {
      if (!migrationId) {
        setError("No migration ID provided");
        setLoading(false);
        return;
      }

      try {
        const migrationData = await migrationService.getMigration(migrationId);
        setMigration(migrationData);
      } catch (error) {
        console.error("Failed to load migration:", error);
        setError("Failed to load migration details");
      } finally {
        setLoading(false);
      }
    };

    loadMigration();
  }, [migrationId]);

  // Update active tab when route changes
  useEffect(() => {
    setActiveTabId(getActiveTabFromRoute());
  }, [window.location.pathname]);

  // Check if analysis has been saved
  const checkAnalysisSaved = async () => {
    if (!migrationId) return;

    try {
      await sourceDataService.getSchema(migrationId);
      setHasAnalysisSaved(true);
    } catch (error) {
      setHasAnalysisSaved(false);
    }
  };

  // Check if code generation is complete
  const checkCodeGenerationStatus = async () => {
    if (!migrationId) return;

    // First check localStorage for persisted job ID
    const storedJobId = localStorage.getItem(
      `codeGeneration_${migrationId}_jobId`
    );

    if (!storedJobId) {
      setCodeGenerationComplete(false);
      return;
    }

    try {
      const jobDetails = await codeGenerationService.getJobDetails(storedJobId);
      const isComplete = jobDetails.status === "completed";
      setCodeGenerationComplete(isComplete);
    } catch (error) {
      console.error("Failed to get code generation status:", error);
      // If stored job doesn't exist anymore, clear it and mark as incomplete
      localStorage.removeItem(`codeGeneration_${migrationId}_jobId`);
      setCodeGenerationComplete(false);
    }
  };

  // Check if mapping is complete (based on validation score OR if user has code generation data)
  const checkMappingStatus = () => {
    // If validation score is 100, mapping is definitely complete
    if (validationScore === 100) {
      setMappingComplete(true);
      return;
    }

    // Also check if there's stored code generation data, which implies mapping was completed
    if (migrationId) {
      const storedJobId = localStorage.getItem(
        `codeGeneration_${migrationId}_jobId`
      );
      if (storedJobId) {
        setMappingComplete(true);
        return;
      }
    }

    // If user is directly navigating to code-generation tab, allow it (they might have completed mapping)
    const currentPath = window.location.pathname;
    if (currentPath.includes("/code-generation")) {
      setMappingComplete(true);
      return;
    }

    setMappingComplete(false);
  };

  useEffect(() => {
    checkAnalysisSaved();
    checkCodeGenerationStatus();
    checkMappingStatus();
  }, [migrationId, state.sourceFiles, validationScore]);

  // Listen for code generation status changes from other components
  useEffect(() => {
    const handleCodeGenerationStatusChange = (event: any) => {
      if (event.detail.migrationId === migrationId) {
        console.log("🔔 Code generation status changed, refreshing...");
        checkCodeGenerationStatus();
      }
    };

    window.addEventListener(
      "codeGenerationStatusChanged",
      handleCodeGenerationStatusChange
    );

    return () => {
      window.removeEventListener(
        "codeGenerationStatusChanged",
        handleCodeGenerationStatusChange
      );
    };
  }, [migrationId]);

  // Conditional polling - only when on relevant tabs or when code generation is active
  useEffect(() => {
    // Only poll if user is on code-generation or execution tabs, or if code generation is in progress
    const shouldPoll =
      activeTabId === "code-generation" ||
      activeTabId === "execution" ||
      (codeGenerationComplete === false && activeTabId === "code-generation");

    if (!shouldPoll || !migrationId) return;

    // Poll for code generation completion only when relevant
    const interval = setInterval(() => {
      console.log("🔄 Polling code generation status from MigrationETLFlow...");
      checkCodeGenerationStatus();
    }, 10000);

    return () => clearInterval(interval);
  }, [migrationId, activeTabId, codeGenerationComplete]);

  if (loading) {
    return (
      <ContentLayout
        header={<Header variant="h1">Loading Migration...</Header>}
      >
        <Container>
          <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
            <SpaceBetween direction="vertical" size="s">
              <Spinner size="large" />
              <Box variant="h3">Loading migration details...</Box>
            </SpaceBetween>
          </Box>
        </Container>
      </ContentLayout>
    );
  }

  if (error || !migration) {
    return (
      <ContentLayout header={<Header variant="h1">Migration Error</Header>}>
        <Container>
          <Alert type="error">{error || "Migration not found"}</Alert>
          <Box padding={{ top: "m" }}>
            <Button onClick={() => navigate("/")}>Back to Dashboard</Button>
          </Box>
        </Container>
      </ContentLayout>
    );
  }

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description={`ETL Process for ${migration.job_name}`}
          actions={
            <Button variant="link" onClick={() => navigate("/")}>
              Back to Dashboard
            </Button>
          }
        >
          Migration ETL: {migration.job_name}
        </Header>
      }
    >
      {/* ETL Process Tabs */}
      <Tabs
        activeTabId={activeTabId}
        onChange={({ detail }) => {
          setActiveTabId(detail.activeTabId);
          // Navigate to the corresponding route
          const tabRoutes = {
            "source-analysis": `/migration/${migrationId}/source`,
            mapping: `/migration/${migrationId}/mapping`,
            "code-generation": `/migration/${migrationId}/code-generation`,
            execution: `/migration/${migrationId}/execution`,
          };
          const newRoute =
            tabRoutes[detail.activeTabId as keyof typeof tabRoutes];
          if (newRoute) navigate(newRoute);
        }}
        tabs={[
          {
            id: "source-analysis",
            label: "Source Analysis & Preprocessing",
            content: (
              <SourceAnalysisRefinement onAnalysisSaved={checkAnalysisSaved} />
            ),
          },
          {
            id: "mapping",
            label: "Mapping Generation",
            content: loading ? (
              <Container>
                <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
                  <SpaceBetween direction="vertical" size="s">
                    <Spinner size="large" />
                    <Box variant="h3">Loading mapping data...</Box>
                    <Box variant="p">
                      Please wait while we load migration and source analysis
                      data.
                    </Box>
                  </SpaceBetween>
                </Box>
              </Container>
            ) : (
              <MappingGeneration onValidationScoreChange={setValidationScore} />
            ),
            disabled: !(
              state.sourceFiles.length > 0 &&
              state.sourceFiles.every((file) => file.status === "processed") &&
              hasAnalysisSaved
            ),
          },
          {
            id: "code-generation",
            label: "Code Generation",
            content: <CodeGeneration />,
            disabled: !mappingComplete,
          },
          {
            id: "execution",
            label: "Execution",
            content: (
              <Container>
                <SpaceBetween direction="vertical" size="m">
                  {!codeGenerationComplete && (
                    <Alert
                      type="info"
                      header="Code Generation Required"
                      dismissAriaLabel="Close alert"
                    >
                      Complete the Code Generation step first to enable
                      execution.
                    </Alert>
                  )}
                  <CodeExecution />
                </SpaceBetween>
              </Container>
            ),
            disabled: !codeGenerationComplete,
          },
        ]}
      />
    </ContentLayout>
  );
};

export default MigrationETLFlow;
