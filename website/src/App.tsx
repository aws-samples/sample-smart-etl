import {
  AppLayout,
  BreadcrumbGroup,
  SideNavigation,
} from "@cloudscape-design/components";
import "@cloudscape-design/global-styles/index.css";
import React, { useState } from "react";
import {
  Route,
  BrowserRouter as Router,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import "./App.css";
import Auth from "./components/Auth";
import LandingPage from "./components/LandingPage/LandingPage";
import NavHeader from "./components/Layout/NavHeader";
import LoadManager from "./components/LoadManager";
import MigrationETLFlow from "./components/MigrationETL/MigrationETLFlow";
import SchemaDefinition from "./components/SchemaDefinition";
import SchemaManager from "./components/SchemaManager";
import {
  AnalysisProvider,
  useAnalysis,
} from "./components/SourceManagement/contexts/AnalysisContext";

// Base navigation items
const baseNavigationItems = [
  {
    type: "link" as const,
    text: "Migrations",
    href: "/",
  },
  {
    type: "link" as const,
    text: "Schema Manager",
    href: "/schema-manager",
  },
  {
    type: "link" as const,
    text: "Load Manager",
    href: "/load-manager",
  },
];

const AppContent: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [activeHref, setActiveHref] = useState(location.pathname);
  const [navigationRefresh, setNavigationRefresh] = useState(0);
  const { state } = useAnalysis();

  // Update activeHref when location changes
  React.useEffect(() => {
    setActiveHref(location.pathname);
  }, [location.pathname]);

  // Listen for code generation status changes to refresh navigation
  React.useEffect(() => {
    const handleCodeGenerationStatusChange = () => {
      setNavigationRefresh((prev) => prev + 1);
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
  }, []);

  // Show ETL navigation when in migration ETL flow
  const isInETLFlow = location.pathname.startsWith("/migration/");

  // Get migration ID from path for ETL navigation
  const migrationId = isInETLFlow ? location.pathname.split("/")[2] : null;

  // Create ETL navigation with proper hrefs for current migration
  const getETLNavigationSection = () => {
    const allFilesProcessed =
      state.sourceFiles.length > 0 &&
      state.sourceFiles.every((file) => file.status === "processed");

    // Check if mapping is complete (you can customize this logic based on your mapping completion criteria)
    const mappingComplete = allFilesProcessed; // For now, assume mapping is complete when files are processed

    // Check if code generation is complete by looking for stored job
    const codeGenerationComplete = migrationId
      ? localStorage.getItem(`codeGeneration_${migrationId}_jobId`) !== null
      : false;

    return {
      type: "section" as const,
      text: "ETL Process",
      items: [
        {
          type: "link" as const,
          text: "Source Analysis",
          href: `/migration/${migrationId}/source`,
        },
        {
          type: "link" as const,
          text: "Mapping Generation",
          href: `/migration/${migrationId}/mapping`,
          disabled: !allFilesProcessed,
        },
        {
          type: "link" as const,
          text: "Code Generation",
          href: `/migration/${migrationId}/code-generation`,
          disabled: !mappingComplete,
        },
        {
          type: "link" as const,
          text: "Execution",
          href: `/migration/${migrationId}/execution`,
          disabled: !codeGenerationComplete,
        },
      ],
    };
  };

  // Force re-evaluation of navigation items when navigationRefresh changes
  const navigationItems = React.useMemo(() => {
    if (isInETLFlow) {
      // This dependency on navigationRefresh will cause re-evaluation
      return [...baseNavigationItems, getETLNavigationSection()];
    }
    return baseNavigationItems;
  }, [isInETLFlow, migrationId, state.sourceFiles, navigationRefresh]);

  const handleNavigate = (detail: any) => {
    const href = detail.href;

    // Check if this is a disabled ETL step
    if (isInETLFlow && migrationId) {
      const etlSection = getETLNavigationSection();
      const clickedItem = etlSection.items.find((item) => item.href === href);
      if (clickedItem?.disabled) {
        return; // Don't navigate to disabled items
      }
    }

    setActiveHref(href);
    navigate(href);
  };

  // Generate breadcrumbs based on current route
  const getBreadcrumbs = () => {
    const path = location.pathname;
    const breadcrumbs = [{ text: "Migration System", href: "/" }];

    switch (path) {
      case "/":
        breadcrumbs.push({ text: "Migrations", href: "/" });
        break;
      case "/schema-manager":
        breadcrumbs.push({
          text: "Schema Manager",
          href: "/schema-manager",
        });
        break;
      case "/load-manager":
        breadcrumbs.push({
          text: "Load Manager",
          href: "/load-manager",
        });
        break;
      case "/etl/source-analysis":
        breadcrumbs.push({ text: "ETL Process", href: "/etl/source-analysis" });
        breadcrumbs.push({
          text: "Source Analysis",
          href: "/etl/source-analysis",
        });
        break;
      case "/etl/mapping":
        breadcrumbs.push({ text: "ETL Process", href: "/etl/source-analysis" });
        breadcrumbs.push({ text: "Mapping Generation", href: "/etl/mapping" });
        break;
      case "/etl/code-generation":
        breadcrumbs.push({ text: "ETL Process", href: "/etl/source-analysis" });
        breadcrumbs.push({
          text: "Code Generation",
          href: "/etl/code-generation",
        });
        break;
      case "/etl/execution":
        breadcrumbs.push({ text: "ETL Process", href: "/etl/source-analysis" });
        breadcrumbs.push({ text: "Execution", href: "/etl/execution" });
        break;
      default:
        if (path.startsWith("/schema-definition/")) {
          breadcrumbs.push({
            text: "Schema Definition",
            href: "/schema-definition",
          });
          breadcrumbs.push({ text: "Visual Builder", href: path });
        } else if (path.startsWith("/migration/")) {
          const pathParts = path.split("/");
          if (pathParts.length >= 4) {
            const migrationId = pathParts[2];
            const step = pathParts[3];
            breadcrumbs.push({
              text: "Migration ETL",
              href: `/migration/${migrationId}/source`,
            });

            switch (step) {
              case "source":
                breadcrumbs.push({ text: "Source Analysis", href: path });
                break;
              case "mapping":
                breadcrumbs.push({ text: "Mapping Generation", href: path });
                break;
              case "code-generation":
                breadcrumbs.push({ text: "Code Generation", href: path });
                break;
              case "execution":
                breadcrumbs.push({ text: "Execution", href: path });
                break;
            }
          }
        }
    }

    return breadcrumbs;
  };

  return (
    <AppLayout
      navigation={
        <SideNavigation
          activeHref={activeHref}
          header={{ href: "/", text: "Migration System" }}
          items={navigationItems}
          onFollow={(event) => {
            if (!event.detail.external) {
              event.preventDefault();
              handleNavigate(event.detail);
            }
          }}
        />
      }
      content={
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/schema-manager" element={<SchemaManager />} />
          <Route path="/load-manager" element={<LoadManager />} />
          <Route path="/schema-definition" element={<SchemaDefinition />} />
          <Route
            path="/migration/:migrationId/source"
            element={<MigrationETLFlow />}
          />
          <Route
            path="/migration/:migrationId/mapping"
            element={<MigrationETLFlow />}
          />
          <Route
            path="/migration/:migrationId/code-generation"
            element={<MigrationETLFlow />}
          />
          <Route
            path="/migration/:migrationId/execution"
            element={<MigrationETLFlow />}
          />
          <Route
            path="/schema-definition/:schemaId"
            element={<SchemaDefinition />}
          />
        </Routes>
      }
      toolsHide
      navigationHide={false}
      breadcrumbs={<BreadcrumbGroup items={getBreadcrumbs()} />}
      contentType="default"
      maxContentWidth={Number.MAX_SAFE_INTEGER}
    />
  );
};

function App() {
  return (
    <Auth>
      <AnalysisProvider>
        <Router>
          <NavHeader />
          <AppContent />
        </Router>
      </AnalysisProvider>
    </Auth>
  );
}

export default App;
