import sys
import os
import boto3
import json
import time
import logging
import re
from typing import List, Dict, Optional, Tuple
from datetime import datetime
from awsglue.transforms import *
from awsglue.utils import getResolvedOptions
from pyspark.context import SparkContext
from awsglue.context import GlueContext
from awsglue.job import Job
from awsglue.dynamicframe import DynamicFrame
from pyspark.sql.functions import col, lit, current_timestamp
from pyspark.sql.types import StructType, ArrayType, MapType, StringType
from botocore.exceptions import ClientError, BotoCoreError
from pyspark.sql.utils import AnalysisException

# Constants for the Glue job
MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024 * 1024  # 5GB
MIN_FILE_SIZE_BYTES = 1  # 1 byte
MAX_COLUMNS_PER_FILE = 1000
DB_BATCH_SIZE = 1000
DB_CONNECTION_TIMEOUT = 30000
DB_SOCKET_TIMEOUT = 60000

# Configure structured logging
logging.basicConfig(
    level=logging.INFO,
    format='%(asctime)s - %(name)s - %(levelname)s - %(message)s'
)
logger = logging.getLogger(__name__)

class ETLJobError(Exception):
    """Custom exception for ETL job errors"""
    pass

class ConfigurationError(ETLJobError):
    """Configuration-related errors"""
    pass

class DataValidationError(ETLJobError):
    """Data validation errors"""
    pass

class ETLProcessor:
    def __init__(self, glue_context: GlueContext, job_args: dict):
        self.glue_context = glue_context
        self.spark = glue_context.spark_session
        self.job_args = job_args
        self.s3_client = boto3.client('s3')
        self.secrets_client = boto3.client('secretsmanager')
        
        # Configuration validation
        self._validate_configuration()
        
        # Job tracking
        self.job_id = f"etl_job_{int(time.time())}"
        self.processed_files = 0
        self.failed_files = 0
        self.total_records = 0
        
        logger.info(f"ETL Job initialized with ID: {self.job_id}")

    def _validate_configuration(self) -> None:
        """Validate required configuration parameters"""
        # Database secret ARN - full ARN format for consistent credential retrieval
        # ARN format: arn:aws:secretsmanager:region:account:secret:name-suffix
        required_params = ['secret_arn', 'target_db', 'csv_path']
        missing_params = []
        
        for param in required_params:
            value = self.job_args.get(param)
            if not value or value == 'CONFIGURED_AT_RUNTIME':
                missing_params.append(param)
        
        if missing_params:
            raise ConfigurationError(f"Missing required parameters: {missing_params}")
        
        # Validate S3 path format
        csv_path = self.job_args.get('csv_path', '')
        if not csv_path.startswith('s3://'):
            raise ConfigurationError(f"Invalid S3 path format: {csv_path}")
        
        logger.info("Configuration validation passed")

    def _get_database_credentials(self) -> Dict[str, str]:
        """Securely retrieve database credentials from AWS Secrets Manager using ARN"""
        # Use the database secret ARN for credential retrieval
        secret_arn = self.job_args['secret_arn']
        max_retries = 3
        
        for attempt in range(max_retries):
            try:
                logger.info(f"Retrieving database credentials (attempt {attempt + 1}/{max_retries})")
                response = self.secrets_client.get_secret_value(SecretId=secret_arn)
                credentials = json.loads(response['SecretString'])
                
                # Validate required credential fields
                required_fields = ['host', 'port', 'username', 'password']
                missing_fields = [field for field in required_fields if field not in credentials]
                
                if missing_fields:
                    raise ConfigurationError(f"Missing credential fields: {missing_fields}")
                
                logger.info("Database credentials retrieved successfully")
                return credentials
                
            except ClientError as e:
                error_code = e.response['Error']['Code']
                if error_code == 'ResourceNotFoundException':
                    raise ConfigurationError(f"Secret not found: {secret_arn}")
                elif error_code == 'InvalidRequestException':
                    raise ConfigurationError(f"Invalid secret request: {secret_arn}")
                elif attempt == max_retries - 1:
                    raise ETLJobError(f"Failed to retrieve credentials after {max_retries} attempts: {str(e)}")
                else:
                    logger.warning(f"Credential retrieval attempt {attempt + 1} failed, retrying...")
                    time.sleep(2 ** attempt)  # Exponential backoff
            except Exception as e:
                raise ETLJobError(f"Unexpected error retrieving credentials: {str(e)}")

    def _write_to_mariadb(self, dynamic_frame: DynamicFrame, table_name: str) -> None:
        """Write data to MariaDB with error handling and validation"""
        if dynamic_frame.count() == 0:
            logger.warning(f"Skipping empty dynamic frame for table: {table_name}")
            return
        
        try:
            credentials = self._get_database_credentials()
            target_db = self.job_args['target_db']
            
            # Sanitize table name to prevent SQL injection
            sanitized_table_name = self._sanitize_table_name(table_name)
            
            # Build JDBC URL with proper escaping
            jdbc_url = (
                f"jdbc:mysql://{credentials['host']}:{credentials['port']}/{target_db}"
                f"?useSSL=false&allowPublicKeyRetrieval=true&connectTimeout={DB_CONNECTION_TIMEOUT}"
                f"&socketTimeout={DB_SOCKET_TIMEOUT}&characterEncoding=utf8&useUnicode=true"
                f"&connectionCollation=utf8mb4_general_ci&serverTimezone=UTC&autoReconnect=true"
            )
            
            dataframe = dynamic_frame.toDF()
            record_count = dataframe.count()
            
            logger.info(f"Writing {record_count} records to table: {sanitized_table_name}")
            
            # Write with retry logic
            max_retries = 3
            for attempt in range(max_retries):
                try:
                    dataframe.write \
                        .format("jdbc") \
                        .option("url", jdbc_url) \
                        .option("dbtable", sanitized_table_name) \
                        .option("user", credentials['username']) \
                        .option("password", credentials['password']) \
                        .option("driver", "com.mysql.cj.jdbc.Driver") \
                        .option("batchsize", str(DB_BATCH_SIZE)) \
                        .option("isolationLevel", "READ_COMMITTED") \
                        .mode("overwrite") \
                        .save()
                    
                    logger.info(f"Successfully wrote {record_count} records to {sanitized_table_name}")
                    self.total_records += record_count
                    return
                    
                except Exception as e:
                    if attempt == max_retries - 1:
                        raise ETLJobError(f"Failed to write to database after {max_retries} attempts: {str(e)}")
                    else:
                        logger.warning(f"Database write attempt {attempt + 1} failed, retrying: {str(e)}")
                        time.sleep(2 ** attempt)
                        
        except Exception as e:
            logger.error(f"Error writing to MariaDB for table {table_name}: {str(e)}")
            raise

    def _sanitize_table_name(self, table_name: str) -> str:
        """Sanitize table name to prevent SQL injection and ensure valid MySQL identifier"""
        # Remove or replace invalid characters
        sanitized = re.sub(r'[^a-zA-Z0-9_]', '_', table_name)
        
        # Ensure it starts with a letter or underscore
        if sanitized and not sanitized[0].isalpha() and sanitized[0] != '_':
            sanitized = f"table_{sanitized}"
        
        # Limit length (MySQL identifier limit is 64 characters)
        sanitized = sanitized[:64]
        
        # Ensure it's not empty
        if not sanitized:
            sanitized = f"table_{int(time.time())}"
        
        return sanitized.lower()

    def _discover_csv_files(self, selected_files: Optional[List[str]] = None) -> Tuple[List[Dict], str]:
        """Discover CSV files in S3 with error handling and validation"""
        csv_path = self.job_args['csv_path']
        
        try:
            # Parse S3 path
            if csv_path.startswith('s3://'):
                csv_path = csv_path[5:]
            
            bucket_name, prefix = csv_path.split('/', 1) if '/' in csv_path else (csv_path, '')
            
            if not prefix.endswith('/processed/') and not prefix.endswith('/processed'):
                prefix = f"{prefix}/processed/" if prefix else "processed/"
            
            logger.info(f"Discovering CSV files in s3://{bucket_name}/{prefix}")
            
            discovered_files = []
            max_files = 1000  # Prevent runaway discovery
            
            try:
                paginator = self.s3_client.get_paginator('list_objects_v2')
                pages = paginator.paginate(Bucket=bucket_name, Prefix=prefix)
                
                for page in pages:
                    if 'Contents' in page:
                        for obj in page['Contents']:
                            if len(discovered_files) >= max_files:
                                logger.warning(f"Reached maximum file limit ({max_files}), stopping discovery")
                                break
                                
                            key = obj['Key']
                            if self._is_valid_csv_file(key, obj['Size']):
                                file_name = key.split('/')[-1]
                                
                                # Filter by selected files if provided
                                if selected_files and not self._matches_selected_files(key, file_name, selected_files):
                                    continue
                                
                                discovered_files.append({
                                    'key': key,
                                    'filename': file_name,
                                    'size': obj['Size'],
                                    'last_modified': obj['LastModified'],
                                    'full_path': f"s3://{bucket_name}/{key}"
                                })
                    
                    if len(discovered_files) >= max_files:
                        break
                        
            except ClientError as e:
                error_code = e.response['Error']['Code']
                if error_code == 'NoSuchBucket':
                    raise ConfigurationError(f"S3 bucket not found: {bucket_name}")
                elif error_code == 'AccessDenied':
                    raise ConfigurationError(f"Access denied to S3 bucket: {bucket_name}")
                else:
                    raise ETLJobError(f"S3 error: {str(e)}")
            
            logger.info(f"Discovered {len(discovered_files)} CSV files")
            
            if not discovered_files:
                raise DataValidationError(f"No valid CSV files found in s3://{bucket_name}/{prefix}")
            
            return discovered_files, bucket_name
            
        except Exception as e:
            logger.error(f"Error discovering CSV files: {str(e)}")
            raise

    def _is_valid_csv_file(self, key: str, size: int) -> bool:
        """Validate if file is a valid CSV file"""
        # Check file extension
        if not key.lower().endswith('.csv'):
            return False
        
        # Check file size (not empty, not too large)
        if size < MIN_FILE_SIZE_BYTES or size > MAX_FILE_SIZE_BYTES:
            logger.warning(f"File {key} size {size} bytes is outside valid range ({MIN_FILE_SIZE_BYTES}-{MAX_FILE_SIZE_BYTES})")
            return False
        
        return True

    def _matches_selected_files(self, key: str, filename: str, selected_files: List[str]) -> bool:
        """Check if file matches selected files criteria"""
        current_exec_id = self._extract_execution_id_from_path(key)
        
        for selected in selected_files:
            if ':' in selected:
                selected_exec_id, selected_filename = selected.split(':', 1)
                if (current_exec_id and 
                    current_exec_id.lower() == selected_exec_id.lower() and 
                    filename.lower() == selected_filename.lower()):
                    return True
            elif filename.lower() == selected.lower():
                return True
        
        return False

    def _extract_execution_id_from_path(self, s3_key: str) -> Optional[str]:
        """Extract execution ID from S3 path"""
        key_parts = s3_key.split('/')
        
        if 'processed' in key_parts:
            processed_idx = key_parts.index('processed')
            if processed_idx + 1 < len(key_parts):
                execution_dir = key_parts[processed_idx + 1]
                uuid_pattern = r'([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})'
                uuid_match = re.search(uuid_pattern, execution_dir, re.IGNORECASE)
                
                if uuid_match:
                    return uuid_match.group(1)[:8]
                else:
                    clean_dir = re.sub(r'[^a-zA-Z0-9]', '', execution_dir)
                    return clean_dir[:8] if len(clean_dir) >= 8 else clean_dir
        
        return None

    def _create_table_name_with_execution_id(self, filename: str, s3_key: str) -> str:
        """Create sanitized table name with execution ID"""
        base_name = re.sub(r'\.(csv|CSV)$', '', filename)
        base_name = re.sub(r'[\s\-\(\)\.]+', '_', base_name)
        base_name = re.sub(r'_+', '_', base_name)
        base_name = base_name.strip('_').lower()
        
        execution_id = self._extract_execution_id_from_path(s3_key)
        
        if execution_id:
            clean_exec_id = re.sub(r'[^a-zA-Z0-9]', '', execution_id)
            table_name = f"{base_name}_{clean_exec_id}"
        else:
            table_name = base_name
        
        return self._sanitize_table_name(table_name)

    def _validate_and_clean_dataframe(self, dataframe, filename: str):
        """Validate and clean DataFrame before processing"""
        try:
            # Check if DataFrame is empty
            if dataframe.count() == 0:
                logger.warning(f"Empty DataFrame for file: {filename}")
                return None
            
            # Handle complex data types
            schema = dataframe.schema
            for field in schema.fields:
                if isinstance(field.dataType, (StructType, ArrayType, MapType)):
                    from pyspark.sql.functions import to_json
                    dataframe = dataframe.withColumn(field.name, to_json(col(field.name)))
            
            # Clean column names
            for column in dataframe.columns:
                clean_column = re.sub(r'[^a-zA-Z0-9_]', '_', column).lower()
                clean_column = re.sub(r'_+', '_', clean_column).strip('_')
                
                if not clean_column:
                    clean_column = f"col_{dataframe.columns.index(column)}"
                
                if column != clean_column:
                    dataframe = dataframe.withColumnRenamed(column, clean_column)
            
            # Add metadata columns
            dataframe = dataframe.withColumn("etl_timestamp", current_timestamp())
            dataframe = dataframe.withColumn("source_file", lit(filename))
            dataframe = dataframe.withColumn("job_id", lit(self.job_id))
            
            migration_id = self.job_args.get('migration_id')
            if migration_id:
                dataframe = dataframe.withColumn("migration_id", lit(migration_id))
            
            # Validate column count (reasonable limit)
            if len(dataframe.columns) > MAX_COLUMNS_PER_FILE:
                raise DataValidationError(f"Too many columns ({len(dataframe.columns)}) in file: {filename}")
            
            logger.info(f"DataFrame validation passed for {filename}: {dataframe.count()} rows, {len(dataframe.columns)} columns")
            return dataframe
            
        except Exception as e:
            logger.error(f"DataFrame validation failed for {filename}: {str(e)}")
            raise DataValidationError(f"DataFrame validation failed for {filename}: {str(e)}")

    def _process_single_file(self, file_info: Dict, bucket_name: str) -> bool:
        """Process a single CSV file with comprehensive error handling"""
        s3_key = file_info['key']
        filename = file_info['filename']
        file_size = file_info['size']
        
        try:
            logger.info(f"Processing file: {filename} ({file_size} bytes)")
            
            table_name = self._create_table_name_with_execution_id(filename, s3_key)
            file_s3_path = f"s3://{bucket_name}/{s3_key}"
            
            # Configure CSV reading options
            format_options = {
                "header": "true",
                "separator": ",",
                "inferSchema": "true",
                "ignoreLeadingWhiteSpace": "true",
                "ignoreTrailingWhiteSpace": "true",
                "multiline": "true",
                "escape": '"',
                "maxColumns": str(MAX_COLUMNS_PER_FILE)  # Prevent excessive columns
            }
            
            # Create dynamic frame with error handling
            try:
                dynamic_frame = self.glue_context.create_dynamic_frame.from_options(
                    connection_type="s3",
                    connection_options={
                        "paths": [file_s3_path],
                        "recurse": False
                    },
                    format="csv",
                    format_options=format_options,
                    transformation_ctx=f"datasource_{table_name}"
                )
            except AnalysisException as e:
                raise DataValidationError(f"Failed to read CSV file {filename}: {str(e)}")
            
            record_count = dynamic_frame.count()
            logger.info(f"File {filename} contains {record_count} records")
            
            if record_count == 0:
                logger.warning(f"Skipping empty file: {filename}")
                return True
            
            # Convert to DataFrame for validation and cleaning
            dataframe = dynamic_frame.toDF()
            cleaned_dataframe = self._validate_and_clean_dataframe(dataframe, filename)
            
            if cleaned_dataframe is None:
                logger.warning(f"Skipping invalid file: {filename}")
                return True
            
            # Convert back to DynamicFrame
            cleaned_dynamic_frame = DynamicFrame.fromDF(
                cleaned_dataframe, 
                self.glue_context, 
                f"cleaned_{table_name}"
            )
            
            # Write to database
            self._write_to_mariadb(cleaned_dynamic_frame, table_name)
            
            logger.info(f"Successfully processed file: {filename} -> {table_name}")
            return True
            
        except Exception as e:
            logger.error(f"Failed to process file {filename}: {str(e)}")
            return False

    def process_files(self) -> Dict[str, any]:
        """Main method to process all discovered files"""
        try:
            # Parse selected files
            selected_files = None
            if self.job_args.get('selected_files'):
                try:
                    selected_files = json.loads(self.job_args['selected_files'])
                    logger.info(f"Processing selected files: {selected_files}")
                except Exception as e:
                    logger.warning(f"Failed to parse selected_files, processing all files: {str(e)}")
            
            # Discover files
            discovered_files, bucket_name = self._discover_csv_files(selected_files)
            
            logger.info(f"Starting processing of {len(discovered_files)} files")
            start_time = time.time()
            
            # Process files
            for i, file_info in enumerate(discovered_files):
                try:
                    logger.info(f"Processing file {i+1}/{len(discovered_files)}: {file_info['filename']}")
                    
                    if self._process_single_file(file_info, bucket_name):
                        self.processed_files += 1
                    else:
                        self.failed_files += 1
                        
                except Exception as e:
                    logger.error(f"Unexpected error processing file {file_info['filename']}: {str(e)}")
                    self.failed_files += 1
            
            # Calculate job statistics
            end_time = time.time()
            duration = end_time - start_time
            
            job_stats = {
                'job_id': self.job_id,
                'total_files': len(discovered_files),
                'processed_files': self.processed_files,
                'failed_files': self.failed_files,
                'total_records': self.total_records,
                'duration_seconds': duration,
                'success_rate': (self.processed_files / len(discovered_files)) * 100 if discovered_files else 0
            }
            
            logger.info(f"Load complete: {job_stats}")
            
            # Fail job if too many files failed
            if self.failed_files > 0 and (self.failed_files / len(discovered_files)) > 0.1:  # More than 10% failure rate
                raise ETLJobError(f"Job failed due to high failure rate: {self.failed_files}/{len(discovered_files)} files failed")
            
            return job_stats
            
        except Exception as e:
            logger.error(f"ETL job failed: {str(e)}")
            raise


def parse_job_arguments() -> dict:
    """Parse and validate job arguments with updated parameter names"""
    try:
        # Database secret configuration - expects ARN format for consistent credential access
        args = getResolvedOptions(sys.argv, [
            'JOB_NAME', 
            'database_name', 
            'target_db', 
            'secret_arn',  # Updated from 'secret_name' to 'secret_arn'
            'csv_path'
        ])
    except Exception:
        # Fallback for development/testing
        logger.warning("Using fallback argument parsing")
        args = {
            'JOB_NAME': 's3-csv-processor-job',
            'database_name': 'smartetl-glue-database',
            'target_db': 'SmartetlProtoDatabase',
            'secret_arn': 'arn:aws:secretsmanager:REGION:ACCOUNT:secret:CONFIGURED_AT_RUNTIME',
            'csv_path': 's3://your-bucket-name'
        }
        
        # Parse additional arguments
        for arg in sys.argv:
            if '=' in arg:
                key, value = arg.split('=', 1)
                key = key.lstrip('-')
                if key in args:
                    args[key] = value

    # Parse optional parameters
    optional_params = ['selected_files', 'migration_id']
    for param in optional_params:
        args[param] = None
    
    # Parse optional arguments
    i = 0
    while i < len(sys.argv):
        arg = sys.argv[i]
        
        if '=' in arg:
            key, value = arg.split('=', 1)
            key = key.lstrip('-')
            if key in optional_params:
                args[key] = value
        elif arg.startswith('--'):
            key = arg.lstrip('-')
            if key in optional_params and i + 1 < len(sys.argv):
                args[key] = sys.argv[i + 1]
                i += 1
        
        i += 1
    
    return args


def main():
    """Main entry point for the ETL job"""
    job_start_time = time.time()
    
    try:
        # Parse arguments
        args = parse_job_arguments()
        logger.info(f"Starting ETL job with arguments: {json.dumps({k: v for k, v in args.items() if k != 'secret_name'})}")
        
        # Initialize Glue context
        sc = SparkContext()
        glue_context = GlueContext(sc)
        job = Job(glue_context)
        job.init(args['JOB_NAME'], args)
        
        # Initialize and run ETL processor
        processor = ETLProcessor(glue_context, args)
        job_stats = processor.process_files()
        
        # Commit job
        job.commit()
        
        total_duration = time.time() - job_start_time
        logger.info(f"Load completed successfully in {total_duration:.2f} seconds")
        logger.info(f"Final statistics: {json.dumps(job_stats)}")
        
    except ConfigurationError as e:
        logger.error(f"Configuration error: {str(e)}")
        sys.exit(1)
    except DataValidationError as e:
        logger.error(f"Data validation error: {str(e)}")
        sys.exit(2)
    except ETLJobError as e:
        logger.error(f"ETL job error: {str(e)}")
        sys.exit(3)
    except Exception as e:
        logger.error(f"Unexpected error: {str(e)}")
        sys.exit(4)


if __name__ == "__main__":
    main()
