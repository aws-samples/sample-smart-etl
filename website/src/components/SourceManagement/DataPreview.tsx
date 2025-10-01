import React, { useState, useEffect } from "react";
import {
  Container,
  Header,
  Table,
  Box,
  Pagination,
  SpaceBetween,
  Button,
  Spinner,
} from "@cloudscape-design/components";
import Papa from "papaparse";

interface DataPreviewProps {
  fileUrl: string; // Actually fileId now
  fileName: string;
  versionId?: string;
}

const DataPreview: React.FC<DataPreviewProps> = ({
  fileUrl,
  fileName,
  versionId,
}) => {
  const [data, setData] = useState<any[]>([]);
  const [columns, setColumns] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [pageSize] = useState(10);

  useEffect(() => {
    loadData();
  }, [fileUrl]);

  const loadData = async () => {
    setLoading(true);
    setError(null);

    try {
      // fileUrl is actually the fileId now
      const fileId = fileUrl;

      // Get analysis data which contains sample_data
      const { sourceDataService } = await import(
        "../../services/sourceDataService"
      );
      const analysis = await sourceDataService.getFileAnalysis(fileId);

      if (
        analysis?.analysis?.sample_data &&
        analysis.analysis.sample_data.length > 0
      ) {
        const sampleData = analysis.analysis.sample_data;
        setData(sampleData);

        // Create columns from the first row
        const columnDefs = Object.keys(sampleData[0]).map((key) => ({
          id: key,
          header: key,
          cell: (item: any) => {
            const value = item[key];
            if (value === null || value === undefined) return "-";
            return String(value);
          },
        }));
        setColumns(columnDefs);
        setTotalPages(Math.ceil(sampleData.length / pageSize));
      } else {
        setError("No sample data available");
      }

      setLoading(false);
    } catch (err) {
      setError(
        `Error loading data: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
      setLoading(false);
    }
  };

  const getCurrentPageData = () => {
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    return data.slice(startIndex, endIndex);
  };

  if (loading) {
    return (
      <Container>
        <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
          <SpaceBetween direction="vertical" size="s">
            <Spinner size="large" />
            <Box variant="p">Loading data preview...</Box>
          </SpaceBetween>
        </Box>
      </Container>
    );
  }

  if (error) {
    return (
      <Container>
        <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
          <SpaceBetween direction="vertical" size="s">
            <Box variant="h3">Error loading data</Box>
            <Box variant="p">{error}</Box>
            <Button onClick={loadData}>Retry</Button>
          </SpaceBetween>
        </Box>
      </Container>
    );
  }

  return (
    <Container
      header={
        <Header
          variant="h2"
          description={versionId ? `Version: ${versionId}` : "Original file"}
        >
          Data Preview: {fileName}
        </Header>
      }
    >
      {data.length > 0 ? (
        <SpaceBetween size="s">
          <Table
            columnDefinitions={columns}
            items={getCurrentPageData()}
            loadingText="Loading data"
            stripedRows
            stickyHeader
          />

          <Box textAlign="center">
            <Pagination
              currentPageIndex={currentPage}
              pagesCount={totalPages}
              onChange={({ detail }) => setCurrentPage(detail.currentPageIndex)}
              ariaLabels={{
                nextPageLabel: "Next page",
                previousPageLabel: "Previous page",
                pageLabel: (pageNumber) =>
                  `Page ${pageNumber} of ${totalPages}`,
              }}
            />
          </Box>

          <Box textAlign="right" variant="small">
            Showing {(currentPage - 1) * pageSize + 1} to{" "}
            {Math.min(currentPage * pageSize, data.length)} of {data.length}{" "}
            rows
          </Box>
        </SpaceBetween>
      ) : (
        <Box textAlign="center" padding={{ top: "l", bottom: "l" }}>
          <Box variant="p">No data available</Box>
        </Box>
      )}
    </Container>
  );
};

export default DataPreview;
