import {
  Box,
  Button,
  Container,
  ContentLayout,
  Header,
  ProgressBar,
  StatusIndicator,
  Table,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Migration, migrationService } from "../../services/migrationService";
import { sourceDataService } from "../../services/sourceDataService";
import NewMigrationModal from "./NewMigrationModal";

const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const [migrations, setMigrations] = useState<Migration[]>([]);
  const [loading, setLoading] = useState(true);
  const [showNewMigrationModal, setShowNewMigrationModal] = useState(false);

  useEffect(() => {
    const fetchMigrations = async () => {
      try {
        const [migrationsData, schemasData] = await Promise.all([
          migrationService.getMigrations(),
          migrationService.getSchemas(),
        ]);

        // Map schema names to migrations
        const migrationsWithSchemaNames = migrationsData.map((migration) => ({
          ...migration,
          schema_name:
            schemasData.find(
              (schema) => schema.schema_id === migration.schema_id
            )?.name || "Unknown Schema",
        }));

        setMigrations(migrationsWithSchemaNames);
      } catch (error) {
        console.error("Failed to fetch migrations:", error);
        // Fallback to mock data on error
        setMigrations([
          {
            id: "job-001",
            job_name: "Customer Data Import",
            schema_id: "schema-001",
            schema_name: "Customer Schema",
            status: "completed",
            progress: 100,
            created_at: "2024-01-15T10:30:00Z",
            owner: "test1",
          },
          {
            id: "job-002",
            job_name: "Product Catalog Update",
            schema_id: "schema-002",
            schema_name: "Product Schema",
            status: "executing",
            progress: 75,
            created_at: "2024-01-15T14:20:00Z",
            owner: "test1",
          },
        ]);
      } finally {
        setLoading(false);
      }
    };

    fetchMigrations();
  }, []);

  const handleMigrationSuccess = () => {
    // Refresh the migrations list
    const fetchMigrations = async () => {
      try {
        const [migrationsData, schemasData] = await Promise.all([
          migrationService.getMigrations(),
          migrationService.getSchemas(),
        ]);

        // Map schema names to migrations
        const migrationsWithSchemaNames = migrationsData.map((migration) => ({
          ...migration,
          schema_name:
            schemasData.find(
              (schema) => schema.schema_id === migration.schema_id
            )?.name || "Unknown Schema",
        }));

        setMigrations(migrationsWithSchemaNames);
      } catch (error) {
        console.error("Failed to fetch migrations:", error);
      }
    };
    fetchMigrations();
  };

  const handleContinueToETL = (migrationId: string) => {
    navigate(`/migration/${migrationId}/source`);
  };

  const handleMigrationClick = (migrationId: string) => {
    navigate(`/migration/${migrationId}/source`);
  };

  const handleDeleteMigration = async (migrationId: string) => {
    if (
      !confirm(
        "Are you sure you want to delete this migration? This will remove all associated files and data."
      )
    ) {
      return;
    }

    try {
      setLoading(true);
      // Delete source data first
      await sourceDataService.deleteSourceData(migrationId);
      // Then delete the migration
      await migrationService.deleteMigration(migrationId);
      // Refresh migrations list
      const [migrationsData, schemasData] = await Promise.all([
        migrationService.getMigrations(),
        migrationService.getSchemas(),
      ]);

      // Map schema names to migrations
      const migrationsWithSchemaNames = migrationsData.map((migration) => ({
        ...migration,
        schema_name:
          schemasData.find((schema) => schema.schema_id === migration.schema_id)
            ?.name || "Unknown Schema",
      }));

      setMigrations(migrationsWithSchemaNames);
    } catch (error) {
      console.error("Failed to delete migration:", error);
      alert("Failed to delete migration. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  const getStatusIndicator = (status: string) => {
    switch (status) {
      case "completed":
        return <StatusIndicator type="success">Completed</StatusIndicator>;
      case "executing":
        return <StatusIndicator type="in-progress">Executing</StatusIndicator>;
      case "failed":
        return <StatusIndicator type="error">Failed</StatusIndicator>;
      default:
        return <StatusIndicator type="pending">Pending</StatusIndicator>;
    }
  };

  return (
    <ContentLayout
      header={
        <Header
          variant="h1"
          description="Monitor and manage your migrations"
          actions={
            <Button
              variant="primary"
              onClick={() => setShowNewMigrationModal(true)}
            >
              New Migration
            </Button>
          }
        >
          Migrations Dashboard
        </Header>
      }
    >
      {/* Recent Jobs */}
      <Container header={<Header variant="h2">Recent Migrations</Header>}>
        <Table
          columnDefinitions={[
            {
              id: "job_name",
              header: "Job Name",
              cell: (item) => (
                <Button
                  variant="link"
                  onClick={() => handleMigrationClick(item.id)}
                >
                  {item.job_name}
                </Button>
              ),
            },
            {
              id: "schema_name",
              header: "Schema",
              cell: (item) => item.schema_name,
            },
            /*{
              id: "status",
              header: "Status",
              cell: (item) => getStatusIndicator(item.status),
            },
            {
              id: "progress",
              header: "Progress",
              cell: (item) => (
                <ProgressBar
                  value={item.progress}
                  additionalInfo={`${item.progress}%`}
                />
              ),
            },*/
            {
              id: "created_at",
              header: "Created",
              cell: (item) => new Date(item.created_at).toLocaleString(),
            },
            {
              id: "owner",
              header: "Owner",
              cell: (item) => item.owner,
            },
            {
              id: "actions",
              header: "Actions",
              cell: (item) => (
                <Button
                  onClick={() => handleDeleteMigration(item.id)}
                  variant="inline-icon"
                  iconName="remove"
                  ariaLabel="Delete migration"
                />
              ),
            },
          ]}
          items={migrations}
          loading={loading}
          loadingText="Loading migrations"
          empty={
            <Box textAlign="center" color="inherit">
              <b>No migrations</b>
              <Box padding={{ bottom: "s" }} variant="p" color="inherit">
                No migrations have been created yet.
              </Box>
              <Button onClick={() => setShowNewMigrationModal(true)}>
                New Migration
              </Button>
            </Box>
          }
        />
      </Container>

      <NewMigrationModal
        visible={showNewMigrationModal}
        onDismiss={() => setShowNewMigrationModal(false)}
        onSuccess={handleMigrationSuccess}
        onContinueToETL={handleContinueToETL}
      />
    </ContentLayout>
  );
};

export default LandingPage;
