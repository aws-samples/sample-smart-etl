import {
  Box,
  Button,
  FormField,
  Input,
  Modal,
  Select,
  SelectProps,
  SpaceBetween,
} from "@cloudscape-design/components";
import React, { useEffect, useState } from "react";
import {
  MigrationCreate,
  migrationService,
  Schema,
} from "../../services/migrationService";

interface NewMigrationModalProps {
  visible: boolean;
  onDismiss: () => void;
  onSuccess: () => void;
  onContinueToETL?: (migrationId: string) => void;
}

const NewMigrationModal: React.FC<NewMigrationModalProps> = ({
  visible,
  onDismiss,
  onSuccess,
  onContinueToETL,
}) => {
  const [jobName, setJobName] = useState("");
  const [selectedSchema, setSelectedSchema] =
    useState<SelectProps.Option | null>(null);
  const [schemas, setSchemas] = useState<Schema[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [createdMigration, setCreatedMigration] = useState<any>(null);
  const [showSuccessActions, setShowSuccessActions] = useState(false);

  useEffect(() => {
    if (visible) {
      fetchSchemas();
    }
  }, [visible]);

  const fetchSchemas = async () => {
    setLoading(true);
    try {
      const data = await migrationService.getSchemas();
      setSchemas(data);
    } catch (error) {
      console.error("Failed to fetch schemas:", error);
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!jobName.trim() || !selectedSchema) {
      return;
    }

    setSubmitting(true);
    try {
      const migrationData: MigrationCreate = {
        job_name: jobName.trim(),
        schema_id: selectedSchema.value as string,
      };

      const migration = await migrationService.createMigration(migrationData);
      setCreatedMigration(migration);
      setShowSuccessActions(true);
      onSuccess();
    } catch (error) {
      console.error("Failed to create migration:", error);
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    // Reset form and state
    setJobName("");
    setSelectedSchema(null);
    setCreatedMigration(null);
    setShowSuccessActions(false);
    onDismiss();
  };

  const handleContinueToETL = () => {
    if (createdMigration && onContinueToETL) {
      onContinueToETL(createdMigration.id);
      handleClose();
    }
  };

  const schemaOptions = schemas.map((schema) => ({
    label: schema.name,
    value: schema.schema_id,
    description: schema.description,
  }));

  return (
    <Modal
      onDismiss={onDismiss}
      visible={visible}
      closeAriaLabel="Close modal"
      footer={
        <Box float="right">
          <SpaceBetween direction="horizontal" size="xs">
            {showSuccessActions ? (
              <>
                <Button variant="link" onClick={handleClose}>
                  Close
                </Button>
                {onContinueToETL && (
                  <Button variant="primary" onClick={handleContinueToETL}>
                    Continue to ETL Process
                  </Button>
                )}
              </>
            ) : (
              <>
                <Button variant="link" onClick={onDismiss}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  onClick={handleSubmit}
                  disabled={!jobName.trim() || !selectedSchema || submitting}
                  loading={submitting}
                >
                  Create Migration
                </Button>
              </>
            )}
          </SpaceBetween>
        </Box>
      }
      header={
        showSuccessActions ? "Migration Created Successfully" : "New Migration"
      }
    >
      <SpaceBetween direction="vertical" size="l">
        {showSuccessActions ? (
          <Box>
            <Box variant="h3">
              Migration "{createdMigration?.job_name}" has been created
              successfully!
            </Box>
            <Box variant="p" padding={{ top: "s" }}>
              You can now close this dialog or continue to the ETL process to
              start analyzing and processing your source data.
            </Box>
          </Box>
        ) : (
          <>
            <FormField
              label="Job Name"
              description="Enter a descriptive name for this migration job"
            >
              <Input
                value={jobName}
                onChange={({ detail }) => setJobName(detail.value)}
                placeholder="e.g., Customer Data Import"
              />
            </FormField>

            <FormField
              label="Schema"
              description="Select the schema to use for this migration"
            >
              <Select
                selectedOption={selectedSchema}
                onChange={({ detail }) =>
                  setSelectedSchema(detail.selectedOption)
                }
                options={schemaOptions}
                placeholder={loading ? "Loading schemas..." : "Choose a schema"}
                disabled={loading}
              />
            </FormField>
          </>
        )}
      </SpaceBetween>
    </Modal>
  );
};

export default NewMigrationModal;
