import React, { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import {
  Container,
  Header,
  SpaceBetween,
  Button,
  Box,
  Alert,
  ProgressBar,
  Badge,
  Cards,
  Spinner,
  StatusIndicator,
  Icon,
} from "@cloudscape-design/components";
import { useCodeGenerationData } from "../hooks/useCodeGenerationData";
import { useCodeGenerationActions } from "../hooks/useCodeGenerationActions";
import { codeGenerationService } from "../services/codeGenerationService";
import type { CodeGenerationRequest, GeneratedFile, CodeGenerationResponse } from "../services/codeGenerationService";

interface CodeGenerationProps {
  // No props needed - we'll get migrationId from URL params
}

interface CodeViewerProps {
  isOpen: boolean;
  onClose: () => void;
  file: GeneratedFile | null;
  jobId: string;
}

const CodeViewer: React.FC<CodeViewerProps> = ({ isOpen, onClose, file, jobId }) => {
  const [fileContent, setFileContent] = useState<string>('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { getFileContent } = useCodeGenerationActions();

  useEffect(() => {
    if (isOpen && file) {
      loadFileContent();
    }
  }, [isOpen, file]);

  const loadFileContent = async () => {
    if (!file) return;
    
    setIsLoading(true);
    setError(null);
    
    try {
      const content = await getFileContent(jobId, file.name);
      setFileContent(content || 'Failed to load file content');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load file content');
    } finally {
      setIsLoading(false);
    }
  };

  if (!isOpen || !file) return null;

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
      zIndex: 1000,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center'
    }}>
      <div style={{
        backgroundColor: 'white',
        border: '1px solid #ddd',
        borderRadius: '8px',
        width: '90vw',
        height: '90vh',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden'
      }}>
        <div style={{
          padding: '20px',
          borderBottom: '1px solid #e9ecef',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div>
            <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '600' }}>{file.name}</h2>
            <div style={{ fontSize: '14px', color: '#666', marginTop: '4px' }}>
              {file.lines} lines • {(file.size / 1024).toFixed(1)} KB
              {file.generated_at && (
                <> • Generated {new Date(file.generated_at).toLocaleDateString()}</>
              )}
            </div>
          </div>
          <SpaceBetween direction="horizontal" size="s">
            <Button
              variant="normal"
              onClick={() => {
                const blob = new Blob([fileContent], { type: 'text/plain' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = file.name;
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download
            </Button>
            <Button variant="primary" onClick={onClose}>
              Close
            </Button>
          </SpaceBetween>
        </div>

        <div style={{ flex: 1, padding: '20px', overflow: 'auto' }}>
          {isLoading && (
            <Box textAlign="center" padding="l">
              <Spinner size="large" />
              <Box margin={{ top: "s" }}>Loading file content...</Box>
            </Box>
          )}
          
          {error && (
            <Alert type="error">
              Failed to load file: {error}
            </Alert>
          )}
          
          {!isLoading && !error && fileContent && (
            <pre style={{
              backgroundColor: '#f8f9fa',
              border: '1px solid #e9ecef',
              borderRadius: '6px',
              padding: '20px',
              margin: 0,
              fontSize: '14px',
              fontFamily: 'Monaco, Consolas, "Courier New", monospace',
              lineHeight: '1.5',
              overflow: 'auto',
              whiteSpace: 'pre-wrap'
            }}>
              {fileContent}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
};

const CodeGeneration: React.FC<CodeGenerationProps> = () => {
  // Get migrationId from URL parameters like CodeExecution does
  const { migrationId } = useParams<{ migrationId: string }>();

  // Early return if no migrationId (shouldn't happen in normal routing)
  if (!migrationId) {
    return (
      <Container>
        <Alert type="error">
          Migration ID not found in URL. Please navigate to this page through the migration dashboard.
        </Alert>
      </Container>
    );
  }

  // State management with localStorage persistence - Initialize as null to handle timing
  const getStoredJobId = () => {
    if (!migrationId) return null;
    const stored = localStorage.getItem(`codeGeneration_${migrationId}_jobId`);
    return stored || null;
  };

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [allJobs, setAllJobs] = useState<CodeGenerationResponse[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [codeViewerOpen, setCodeViewerOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<GeneratedFile | null>(null);
  const [isInitialized, setIsInitialized] = useState(false);

  // Hooks - enable polling when on Code Generation screen and we have a job ID
  const { job, loading, error: jobError, refresh } = useCodeGenerationData(selectedJobId || undefined, !!selectedJobId);
  const { generateCode, generatingJobs } = useCodeGenerationActions();

  // Get current job status
  const isGenerating = generatingJobs.size > 0 || job?.status === 'processing';
  const isCompleted = job?.status === 'completed';
  const isFailed = job?.status === 'failed';
  const hasPreviousJob = allJobs.length > 0;

  // Persist selected job ID to localStorage
  const updateSelectedJobId = (jobId: string | null) => {
    setSelectedJobId(jobId);
    if (jobId) {
      localStorage.setItem(`codeGeneration_${migrationId}_jobId`, jobId);
    } else {
      localStorage.removeItem(`codeGeneration_${migrationId}_jobId`);
    }
  };

  // Reset and initialize state when migrationId changes (handles both initial load and migration switching)
  useEffect(() => {
    if (!migrationId) return;
    
    console.log(`🔄 Initializing CodeGeneration for migration: ${migrationId}`);
    
    // Reset state for new migration
    setError(null);
    setCodeViewerOpen(false);
    setSelectedFile(null);
    setAllJobs([]);
    setIsInitialized(false);
    
    // Get stored job ID for this migration - now migrationId is guaranteed to be available
    const storedJobId = getStoredJobId();
    console.log(`🔍 Found stored job ID for ${migrationId}: ${storedJobId}`);
    
    // Update selectedJobId to trigger useCodeGenerationData hook
    setSelectedJobId(storedJobId);
    
    // Always run job discovery to populate allJobs for display logic
    const initializeJobs = async () => {
      try {
        await discoverJobs();
        
        // Only run auto-selection if we don't have a stored job ID
        if (!storedJobId) {
          console.log(`📋 No stored job found, running job discovery for ${migrationId}`);
          await discoverAndSelectMigrationJob();
        } else {
          console.log(`📌 Using stored job ID: ${storedJobId}`);
        }
      } catch (error) {
        console.error('Failed to initialize jobs:', error);
      } finally {
        setIsInitialized(true);
      }
    };
    
    initializeJobs();
  }, [migrationId]);

  // Auto-refresh when generating to ensure we catch completion
  useEffect(() => {
    if (isGenerating) {
      const interval = setInterval(() => {
        console.log('🔄 Auto-refreshing for generation completion...');
        refresh();
        discoverJobs();
      }, 3000); // Refresh every 3 seconds while generating
      
      return () => clearInterval(interval);
    }
  }, [isGenerating, refresh]);

  // Debug logging for job status changes and trigger parent updates
  useEffect(() => {
    if (job) {
      console.log(`📊 Job Status Update: ${job.status} | Progress: ${job.overall_progress}% | Agent: ${job.current_agent}`);
      
      // Notify parent component about completion status change
      if (job.status === 'completed' || job.status === 'failed') {
        // Trigger a storage event to notify other components
        window.dispatchEvent(new CustomEvent('codeGenerationStatusChanged', {
          detail: { migrationId, jobId: job.job_id, status: job.status }
        }));
      }
    }
  }, [job?.status, job?.overall_progress, job?.current_agent, migrationId]);

  const discoverJobs = async () => {
    try {
      const response = await codeGenerationService.listJobs(50);
      setAllJobs(response.jobs || []);
      return response.jobs || [];
    } catch (err) {
      console.error('Failed to load jobs:', err);
      return [];
    }
  };

  // Optimized function to discover and auto-select migration-specific job (only when no stored job exists)
  const discoverAndSelectMigrationJob = async () => {
    try {
      console.log(`🔍 Running job discovery for migration: ${migrationId}`);
      const jobs = await discoverJobs();

      // Filter jobs that are associated with this migration
      const migrationJobs = jobs.filter((job: any) => {
        // Check if job has migration context in its request or output paths
        const hasRequestData = job.request && (
          job.request.source_schema_path?.includes(migrationId) ||
          job.request.migration_mapping_path?.includes(migrationId)
        );
        
        // Also check if any generated files contain migration-specific paths
        const hasOutputData = job.generated_files?.some((file: GeneratedFile) => 
          file.path?.includes(migrationId)
        );

        // Also check if the job ID itself matches the migration ID (common pattern)
        const jobIdMatches = job.job_id === migrationId;

        return hasRequestData || hasOutputData || jobIdMatches;
      });

      console.log(`🔍 Found ${migrationJobs.length} migration-specific jobs for ${migrationId}`);

      if (migrationJobs.length > 0) {
        // Get the most recent job (assuming they're sorted by creation date)
        const mostRecentJob = migrationJobs.sort((a: any, b: any) => 
          new Date(b.created_at || b.updated_at || 0).getTime() - 
          new Date(a.created_at || a.updated_at || 0).getTime()
        )[0];

        console.log(`📌 Auto-selecting most recent migration job: ${mostRecentJob.job_id}`);
        updateSelectedJobId(mostRecentJob.job_id);
      } else {
        console.log(`📋 No migration-specific jobs found for ${migrationId}`);
      }
    } catch (err) {
      console.error('Failed to discover migration jobs:', err);
    }
  };

  // Validate that a stored job ID still exists and is accessible
  const validateStoredJob = async (jobId: string): Promise<boolean> => {
    try {
      await codeGenerationService.getJobDetails(jobId);
      console.log(`✅ Validated stored job exists: ${jobId}`);
      return true;
    } catch (err) {
      console.log(`❌ Stored job no longer exists: ${jobId}`);
      // Clear the invalid stored job ID
      updateSelectedJobId(null);
      return false;
    }
  };

  const handleGenerateCode = async () => {
    setError(null);

    try {
      const request: CodeGenerationRequest = {
        // Let the backend API construct the correct S3 paths
        source_schema_path: `${migrationId}/source/schema_${migrationId}.yaml`,
        target_schema_path: `auto-discover`,
        migration_mapping_path: `${migrationId}/mapping/mappings.yaml`,
        output_format: "python",
        generate_tests: false,
        include_validation: true
      };

      const response = await generateCode(request);
      
      if (response) {
        updateSelectedJobId(response.job_id);
        setTimeout(discoverAndSelectMigrationJob, 2000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start code generation');
    }
  };

  const handleRegenerateCode = async () => {
    await handleGenerateCode();
  };

  // Show loading state while initializing
  if (!isInitialized) {
    return (
      <Container>
        <Box textAlign="center" padding="xl">
          <SpaceBetween direction="vertical" size="m">
            <Spinner size="large" />
            <Box variant="h3">Initializing Code Generation...</Box>
            <Box variant="p" color="text-body-secondary">
              Loading previous code generation data for this migration
            </Box>
          </SpaceBetween>
        </Box>
      </Container>
    );
  }

  return (
    <Container>
      <SpaceBetween direction="vertical" size="xl">
        
        {/* Hero Section - Status-focused */}
        <div style={{ 
          padding: '32px',
          background: isCompleted 
            ? 'linear-gradient(135deg, #52c41a 0%, #73d13d 100%)' // Green when complete
            : isFailed
            ? 'linear-gradient(135deg, #ff4d4f 0%, #ff7875 100%)' // Red when failed
            : isGenerating 
            ? 'linear-gradient(135deg, #fa8c16 0%, #ffa940 100%)' // Orange when generating
            : 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)', // Blue when ready
          borderRadius: '12px',
          color: 'white'
        }}>
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'space-between',
            maxWidth: '800px',
            margin: '0 auto'
          }}>
            <div style={{ textAlign: 'left' }}>
              <h2 style={{ 
                fontSize: '24px', 
                fontWeight: '600', 
                margin: '0 0 8px 0',
                textShadow: '0 1px 2px rgba(0,0,0,0.1)'
              }}>
                {isCompleted ? '✅ Code Generation Complete' : 
                 isFailed ? '❌ Code Generation Failed' :
                 isGenerating ? '⚡ Generating ETL Code...' : 
                 '🚀 Code Generation'}
              </h2>
              <p style={{ 
                fontSize: '16px', 
                margin: 0,
                opacity: 0.9
              }}>
                {isCompleted ? `${job?.generated_files?.length || 0} Python files ready` :
                 isFailed ? 'Pipeline encountered an error and was stopped' :
                 isGenerating ? 'AI agents creating your ETL transformations' :
                 'Ready to generate Python ETL code'}
              </p>
            </div>
            
            <SpaceBetween direction="horizontal" size="s">
              {!isCompleted && !isFailed && (
                <Button
                  variant={isGenerating ? "normal" : "primary"}
                  onClick={handleGenerateCode}
                  loading={isGenerating}
                  disabled={isGenerating}
                  iconName={isGenerating ? undefined : "add-plus"}
                >
                  {isGenerating ? 'Generating...' : 'Generate Code'}
                </Button>
              )}
              
              {(isCompleted || isFailed) && (
                <Button
                  variant="primary"
                  onClick={handleRegenerateCode}
                  iconName="refresh"
                >
                  {isFailed ? 'Try Again' : 'Generate New'}
                </Button>
              )}
            </SpaceBetween>
          </div>
        </div>

        {/* Error Alert */}
        {error && (
          <Alert type="error" dismissible onDismiss={() => setError(null)}>
            {error}
          </Alert>
        )}

        {jobError && (
          <Alert type="error">
            {jobError}
          </Alert>
        )}

        {/* Progress Section - Only show when generating */}
        {isGenerating && job && (
          <Container>
            <div style={{ 
              padding: '30px',
              background: '#fff7e6',
              borderRadius: '8px',
              border: '1px solid #ffd591'
            }}>
              <SpaceBetween direction="vertical" size="l">
                <div style={{ textAlign: 'center' }}>
                  <Icon name="status-in-progress" size="medium" />
                  <h2 style={{ 
                    fontSize: '24px', 
                    margin: '12px 0 8px 0',
                    color: '#d46b08'
                  }}>
                    ⚡ Generating your ETL code...
                  </h2>
                  <p style={{ color: '#8c8c8c', margin: 0 }}>
                    Our AI agents are analyzing your schemas and creating optimized code
                  </p>
                </div>

                <ProgressBar
                  value={job.overall_progress || 0}
                  description={job.current_step || 'Processing...'}
                  variant="flash"
                />

                <div style={{ 
                  display: 'flex', 
                  justifyContent: 'center',
                  gap: '40px',
                  fontSize: '16px'
                }}>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: '600', fontSize: '20px', color: '#1890ff' }}>
                      {job.overall_progress || 0}%
                    </div>
                    <div style={{ color: '#8c8c8c' }}>Progress</div>
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: '600', fontSize: '20px', color: '#52c41a' }}>
                      {job.current_agent || 'Starting'}
                    </div>
                    <div style={{ color: '#8c8c8c' }}>Current Agent</div>
                  </div>
                </div>
              </SpaceBetween>
            </div>
          </Container>
        )}

        {/* Failed State Section - Only show when failed */}
        {isFailed && job && (
          <Container>
            <div style={{ 
              padding: '30px',
              background: '#fff2f0',
              borderRadius: '8px',
              border: '1px solid #ffccc7'
            }}>
              <SpaceBetween direction="vertical" size="l">
                <div style={{ textAlign: 'center' }}>
                  <Icon name="status-negative" size="medium" />
                  <h2 style={{ 
                    fontSize: '24px', 
                    margin: '12px 0 8px 0',
                    color: '#cf1322'
                  }}>
                    ❌ Code generation failed
                  </h2>
                  <p style={{ color: '#8c8c8c', margin: 0 }}>
                    The pipeline encountered an error and was stopped
                  </p>
                </div>

                {(job as any).failure_reason && (
                  <Alert type="error" header="Error Details">
                    {(job as any).failure_reason}
                  </Alert>
                )}

                <div style={{ 
                  display: 'flex', 
                  justifyContent: 'center',
                  gap: '40px',
                  fontSize: '16px'
                }}>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: '600', fontSize: '20px', color: '#cf1322' }}>
                      {job.overall_progress || 0}%
                    </div>
                    <div style={{ color: '#8c8c8c' }}>Progress When Failed</div>
                  </div>
                  <div style={{ textAlign: 'center' }}>
                    <div style={{ fontWeight: '600', fontSize: '20px', color: '#8c8c8c' }}>
                      {job.current_agent || 'Unknown'}
                    </div>
                    <div style={{ color: '#8c8c8c' }}>Failed At Agent</div>
                  </div>
                </div>

                <div style={{ textAlign: 'center' }}>
                  <Button
                    variant="primary"
                    onClick={handleRegenerateCode}
                    iconName="refresh"
                  >
                    Try Again
                  </Button>
                </div>
              </SpaceBetween>
            </div>
          </Container>
        )}

        {/* Generated Files Grid - Only when completed */}
        {isCompleted && job?.generated_files && job.generated_files.length > 0 && (
          <Container 
            header={
              <Header variant="h2">
                📁 Generated Files
              </Header>
            }
          >
            <Cards
              ariaLabels={{
                itemSelectionLabel: (data, file: GeneratedFile) => `View ${file.name}`,
                selectionGroupLabel: 'Generated files',
              }}
              cardDefinition={{
                header: (file: GeneratedFile) => (
                  <SpaceBetween direction="horizontal" size="xs">
                    <Box variant="h3" fontSize="heading-s">{file.name}</Box>
                    <Badge color="blue">{file.type}</Badge>
                  </SpaceBetween>
                ),
                sections: [
                  {
                    id: 'details',
                    content: (file: GeneratedFile) => (
                      <SpaceBetween direction="vertical" size="s">
                        <div style={{ 
                          display: 'flex', 
                          justifyContent: 'space-between',
                          fontSize: '14px',
                          color: '#666'
                        }}>
                          <span>📏 {file.lines} lines</span>
                          <span>💾 {(file.size / 1024).toFixed(1)} KB</span>
                        </div>
                        
                        <Button
                          variant="primary"
                          fullWidth
                          onClick={() => {
                            setSelectedFile(file);
                            setCodeViewerOpen(true);
                          }}
                        >
                          View Code
                        </Button>
                      </SpaceBetween>
                    ),
                  }
                ],
              }}
              cardsPerRow={[
                { cards: 1 }, 
                { minWidth: 500, cards: 2 }, 
                { minWidth: 800, cards: 3 }
              ]}
              items={job.generated_files}
            />
          </Container>
        )}

        {/* Loading State */}
        {loading && !job && (
          <Box textAlign="center" padding="xl">
            <Spinner size="large" />
            <Box margin={{ top: "s" }}>Loading job status...</Box>
          </Box>
        )}

        {/* Empty State - When no jobs exist */}
        {!loading && !job && allJobs.length === 0 && (
          <Container>
            <div style={{ 
              textAlign: 'center', 
              padding: '60px 20px',
              color: '#8c8c8c'
            }}>
              <Icon name="file" size="large" />
              <h3 style={{ margin: '16px 0 8px 0' }}>Ready to Generate ETL Code</h3>
              <p style={{ margin: 0 }}>
                Click "Generate ETL Code" above to create your first set of transformation scripts
              </p>
            </div>
          </Container>
        )}

      </SpaceBetween>
      
      {/* Code Viewer Modal */}
      {selectedJobId && (
        <CodeViewer
          isOpen={codeViewerOpen}
          onClose={() => {
            setCodeViewerOpen(false);
            setSelectedFile(null);
          }}
          file={selectedFile}
          jobId={selectedJobId}
        />
      )}
    </Container>
  );
};

export default CodeGeneration;
