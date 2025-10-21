import os
import csv
import io
import boto3
import uuid
import json
import pandas as pd
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Request
from typing import List, Optional
from pydantic import BaseModel
from api.schema.user import User
from api.schema.source_file import SourceFile, SourceFileCreate, FileUploadResponse
from api.utilities.column_utils import trim_column_name, trim_column_names_dict
from api.utilities.bedrock_client import BedrockAnalysisClient
from api.utilities.config import config

class AIAnalysisRequest(BaseModel):
    user_context: Optional[str] = ""

router = APIRouter()

# DynamoDB setup
dynamodb = boto3.resource('dynamodb')
source_table_name = os.environ.get('SOURCE_TABLE_NAME')
source_table = dynamodb.Table(source_table_name) if source_table_name else None

# S3 setup
etl_bucket_name = os.environ.get('ETL_BUCKET_NAME')
s3_client = boto3.client('s3')

# AI Analysis Jobs table
ai_analysis_jobs_table_name = os.environ.get('AI_ANALYSIS_JOBS_TABLE')
ai_analysis_jobs_table = dynamodb.Table(ai_analysis_jobs_table_name) if ai_analysis_jobs_table_name else None

# Schema and Migration tables
schema_table_name = os.environ.get('SCHEMA_TABLE_NAME')
migration_table_name = os.environ.get('MIGRATION_TABLE_NAME')
schema_table = dynamodb.Table(schema_table_name) if schema_table_name else None
migration_table = dynamodb.Table(migration_table_name) if migration_table_name else None

@router.post("/upload", response_model=FileUploadResponse)
async def create_file_upload(file_data: SourceFileCreate, request: Request):
    """Create a presigned URL for file upload"""
    print(f"[DEBUG] create_file_upload called with: {file_data}")
    
    # Debug: Print raw request body
    try:
        body = await request.body()
        print(f"[DEBUG] Raw request body: {body.decode('utf-8')}")
    except Exception as e:
        print(f"[DEBUG] Error reading request body: {e}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    if not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Storage not configured")
    
    try:
        file_id = str(uuid.uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        
        # Create file path: migration_id/source/file_name
        file_path = f"{file_data.migration_id}/source/{file_id}_{file_data.file_name}"
        
        # Create source file record
        source_file_item = {
            'file_id': file_id,
            'migration_id': file_data.migration_id,
            'file_name': file_data.file_name,
            'file_path': file_path,
            'file_size': file_data.file_size,
            'content_type': file_data.content_type,
            'status': 'uploading',
            'created_at': created_at,
            'updated_at': created_at,
            'owner': current_user.name
        }
        
        print(f"[DEBUG] Storing file with size: {file_data.file_size}")
        print(f"[DEBUG] Source file item: {source_file_item}")
        
        # Save to DynamoDB
        source_table.put_item(Item=source_file_item)
        
        # Generate presigned URL for upload
        upload_url = s3_client.generate_presigned_url(
            'put_object',
            Params={
                'Bucket': etl_bucket_name,
                'Key': file_path,
                'ContentType': file_data.content_type
            },
            ExpiresIn=3600  # 1 hour
        )
        
        return FileUploadResponse(
            file_id=file_id,
            upload_url=upload_url,
            file_path=file_path
        )
        
    except Exception as e:
        print(f"[DEBUG] Exception in create_file_upload: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to create file upload: {str(e)}")

@router.post("/upload/{file_id}/complete")
async def complete_file_upload(file_id: str, request: Request):
    """Mark file upload as complete"""
    print(f"[DEBUG] complete_file_upload called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # Update file status to uploaded
        updated_at = datetime.now(timezone.utc).isoformat()
        
        # First get the current item to get migration_id for the key
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        item = items[0]
        
        # Update the item
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': item['migration_id']
            },
            UpdateExpression='SET #status = :status, updated_at = :updated_at',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':status': 'uploaded',
                ':updated_at': updated_at
            }
        )
        
        return {"message": "File upload completed successfully"}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in complete_file_upload: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to complete file upload: {str(e)}")

@router.get("/files/{migration_id}", response_model=List[SourceFile])
async def get_migration_files(migration_id: str, request: Request):
    """Get all files for a migration"""
    print(f"[DEBUG] get_migration_files called for migration_id: {migration_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    try:
        # Query files by migration_id
        response = source_table.scan(
            FilterExpression='migration_id = :migration_id',
            ExpressionAttributeValues={':migration_id': migration_id}
        )
        
        files = []
        for item in response.get('Items', []):
            print(f"[DEBUG] DynamoDB item: {item}")
            print(f"[DEBUG] File size from DB: {item.get('file_size', 'MISSING')}")
            
            source_file = SourceFile(
                file_id=item['file_id'],
                migration_id=item['migration_id'],
                file_name=item['file_name'],
                file_path=item['file_path'],
                file_size=item['file_size'],
                content_type=item['content_type'],
                status=item['status'],
                created_at=item['created_at'],
                updated_at=item['updated_at'],
                owner=item['owner']
            )
            print(f"[DEBUG] Created SourceFile with size: {source_file.file_size}")
            files.append(source_file)
        
        # Sort by created_at descending
        files.sort(key=lambda f: f.created_at, reverse=True)
        
        return files
        
    except Exception as e:
        print(f"[DEBUG] Exception in get_migration_files: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get migration files: {str(e)}")

@router.post("/analyze/{file_id}")
async def analyze_file(file_id: str, request: Request):
    """Analyze a source file and store results in S3"""
    print(f"[DEBUG] analyze_file called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    if not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Update status to analyzing
        updated_at = datetime.now(timezone.utc).isoformat()
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': file_item['migration_id']
            },
            UpdateExpression='SET #status = :status, updated_at = :updated_at',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':status': 'analyzing',
                ':updated_at': updated_at
            }
        )
        
        # Download file from S3 for analysis
        file_content = s3_client.get_object(
            Bucket=etl_bucket_name,
            Key=file_item['file_path']
        )['Body'].read().decode('utf-8')
        
        # Perform basic CSV analysis
        import csv
        import io
        
        # Read CSV and trim column names
        csv_reader = csv.DictReader(io.StringIO(file_content))
        rows = []
        for row in csv_reader:
            # Create new row with trimmed column names
            trimmed_row = trim_column_names_dict(row)
            rows.append(trimmed_row)
        
        if not rows:
            raise HTTPException(status_code=400, detail="File is empty or invalid CSV")
        
        # Basic analysis
        analysis_result = {
            "file_id": file_id,
            "file_name": file_item['file_name'],
            "analysis": {
                "row_count": len(rows),
                "column_count": len(rows[0].keys()) if rows else 0,
                "columns": [],
                "sample_data": rows[:10],  # First 10 rows for preview
                "data_quality": {
                    "completeness": 0.0,  # Will be calculated
                    "consistency": 0.0,   # Will be calculated
                    "accuracy": 0.0,      # Will be calculated
                    "overall_score": 0.0  # Will be calculated
                }
            }
        }
        
        # Analyze each column, ignoring columns with empty/null/blank names
        valid_columns = []
        for i, column_name in enumerate(rows[0].keys()):
            # Trim whitespace from column name
            column_name = trim_column_name(column_name)
            # Skip columns with empty, null, or blank names
            if not column_name:
                continue
                
            column_values = [row.get(column_name, '') for row in rows]
            non_empty_values = [v for v in column_values if v and str(v).strip()]
            
            # Determine data type
            data_type = "string"
            if non_empty_values:
                try:
                    [float(v) for v in non_empty_values[:10]]
                    data_type = "number"
                except:
                    pass
            
            column_analysis = {
                "column_id": f"col-{len(valid_columns)+1}",
                "name": column_name,
                "data_type": data_type,
                "null_count": len(column_values) - len(non_empty_values),
                "unique_count": len(set(column_values)),
                "statistics": {},
                "quality_issues": []
            }
            
            valid_columns.append(column_analysis)
        
        analysis_result["analysis"]["columns"] = valid_columns
        analysis_result["analysis"]["column_count"] = len(valid_columns)
        
        # Calculate actual data quality metrics
        total_cells = len(rows) * len(valid_columns) if valid_columns else 0
        total_null_cells = sum(col['null_count'] for col in valid_columns)
        
        # Completeness: percentage of non-null values
        completeness = ((total_cells - total_null_cells) / total_cells * 100) if total_cells > 0 else 0
        
        # Consistency: based on data type consistency (simplified)
        consistency_score = 100.0  # Start with perfect score
        for col in valid_columns:
            if col['data_type'] == 'number':
                # Check if numeric columns have reasonable consistency
                non_null_count = len(rows) - col['null_count']
                if non_null_count > 0 and col['unique_count'] / non_null_count < 0.1:
                    consistency_score -= 10  # Penalize low uniqueness in numeric data
        
        # Accuracy: based on data format issues (simplified)
        accuracy = max(80.0, 100.0 - (total_null_cells / max(total_cells, 1) * 20))
        
        # Overall score: weighted average
        overall_score = (completeness * 0.4 + consistency_score * 0.3 + accuracy * 0.3)
        
        analysis_result["analysis"]["data_quality"] = {
            "completeness": round(completeness, 1),
            "consistency": round(consistency_score, 1),
            "accuracy": round(accuracy, 1),
            "overall_score": round(overall_score, 1)
        }
        
        # Store analysis in S3
        analysis_filename = f"analysis_{file_id}_{file_item['file_name']}.json"
        analysis_path = f"{file_item['migration_id']}/source/{analysis_filename}"
        
        s3_client.put_object(
            Bucket=etl_bucket_name,
            Key=analysis_path,
            Body=json.dumps(analysis_result, indent=2),
            ContentType='application/json'
        )
        
        # Update file record with analysis path and status
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': file_item['migration_id']
            },
            UpdateExpression='SET #status = :status, analysis_path = :analysis_path, updated_at = :updated_at',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':status': 'analyzed',
                ':analysis_path': analysis_path,
                ':updated_at': updated_at
            }
        )
        
        return {
            "message": "File analyzed successfully", 
            "analysis_path": analysis_path,
            "analysis": analysis_result
        }
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in analyze_file: {str(e)}")
        # Update status to error if analysis fails
        try:
            source_table.update_item(
                Key={
                    'file_id': file_id,
                    'migration_id': file_item['migration_id']
                },
                UpdateExpression='SET #status = :status, updated_at = :updated_at',
                ExpressionAttributeNames={'#status': 'status'},
                ExpressionAttributeValues={
                    ':status': 'error',
                    ':updated_at': datetime.now(timezone.utc).isoformat()
                }
            )
        except:
            pass
        raise HTTPException(status_code=500, detail=f"Failed to analyze file: {str(e)}")

@router.get("/analysis/{file_id}")
async def get_file_analysis(file_id: str, request: Request):
    """Get analysis results for a file"""
    print(f"[DEBUG] get_file_analysis called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table:
        raise HTTPException(status_code=500, detail="Database not configured")
    
    if not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Check if file has been analyzed
        if 'analysis_path' not in file_item:
            raise HTTPException(status_code=404, detail="Analysis not found for this file")
        
        # Get analysis from S3
        analysis_content = s3_client.get_object(
            Bucket=etl_bucket_name,
            Key=file_item['analysis_path']
        )['Body'].read().decode('utf-8')
        
        analysis_data = json.loads(analysis_content)
        
        # If sample_data is missing, add it from the original file
        if 'sample_data' not in analysis_data.get('analysis', {}):
            try:
                file_content = s3_client.get_object(
                    Bucket=etl_bucket_name,
                    Key=file_item['file_path']
                )['Body'].read().decode('utf-8')
                
                import csv
                import io
                csv_reader = csv.DictReader(io.StringIO(file_content))
                rows = list(csv_reader)
                analysis_data['analysis']['sample_data'] = rows[:10]
            except Exception as e:
                print(f"[DEBUG] Could not add sample data: {str(e)}")
                analysis_data['analysis']['sample_data'] = []
        
        return analysis_data
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in get_file_analysis: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get analysis: {str(e)}")

@router.get("/rules/{file_id}")
async def get_preprocessing_rules(file_id: str, request: Request):
    """Get preprocessing rules for a file"""
    print(f"[DEBUG] get_preprocessing_rules called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Check if rules file exists
        if 'rules_path' not in file_item:
            return {"rules": []}
        
        # Get rules from S3
        try:
            rules_content = s3_client.get_object(
                Bucket=etl_bucket_name,
                Key=file_item['rules_path']
            )['Body'].read().decode('utf-8')
            
            rules_data = json.loads(rules_content)
            return rules_data
        except s3_client.exceptions.NoSuchKey:
            return {"rules": []}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in get_preprocessing_rules: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get rules: {str(e)}")

@router.post("/rules/{file_id}")
async def save_preprocessing_rules(file_id: str, rules_data: dict, request: Request):
    """Save preprocessing rules for a file"""
    print(f"[DEBUG] save_preprocessing_rules called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Create rules file path
        rules_filename = f"rules_{file_id}_{file_item['file_name']}.json"
        rules_path = f"{file_item['migration_id']}/source/{rules_filename}"
        
        # Save rules to S3
        s3_client.put_object(
            Bucket=etl_bucket_name,
            Key=rules_path,
            Body=json.dumps(rules_data, indent=2),
            ContentType='application/json'
        )
        
        # Update file record with rules path and set status to reprocessing if previously processed
        updated_at = datetime.now(timezone.utc).isoformat()
        
        if file_item.get('status') == 'processed':
            # File was processed, set to reprocessing
            source_table.update_item(
                Key={
                    'file_id': file_id,
                    'migration_id': file_item['migration_id']
                },
                UpdateExpression='SET rules_path = :rules_path, updated_at = :updated_at, #status = :status',
                ExpressionAttributeNames={'#status': 'status'},
                ExpressionAttributeValues={
                    ':rules_path': rules_path,
                    ':updated_at': updated_at,
                    ':status': 'reprocessing'
                }
            )
        else:
            # File not processed yet, just update rules path
            source_table.update_item(
                Key={
                    'file_id': file_id,
                    'migration_id': file_item['migration_id']
                },
                UpdateExpression='SET rules_path = :rules_path, updated_at = :updated_at',
                ExpressionAttributeValues={
                    ':rules_path': rules_path,
                    ':updated_at': updated_at
                }
            )
        
        return {"message": "Rules saved successfully", "rules_path": rules_path}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in save_preprocessing_rules: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to save rules: {str(e)}")

@router.delete("/rules/{file_id}")
async def delete_preprocessing_rules(file_id: str, request: Request):
    """Delete preprocessing rules for a file"""
    print(f"[DEBUG] delete_preprocessing_rules called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Delete rules file from S3 if it exists
        if 'rules_path' in file_item:
            try:
                s3_client.delete_object(
                    Bucket=etl_bucket_name,
                    Key=file_item['rules_path']
                )
            except s3_client.exceptions.NoSuchKey:
                pass  # File doesn't exist, that's fine
        
        # Remove rules path from DynamoDB
        updated_at = datetime.now(timezone.utc).isoformat()
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': file_item['migration_id']
            },
            UpdateExpression='REMOVE rules_path SET updated_at = :updated_at',
            ExpressionAttributeValues={
                ':updated_at': updated_at
            }
        )
        
        return {"message": "Rules deleted successfully"}
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in delete_preprocessing_rules: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to delete rules: {str(e)}")

@router.post("/process/{file_id}")
async def process_file_data(file_id: str, request: Request):
    """Process file data with or without rules"""
    print(f"[DEBUG] process_file_data called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Update status to processing
        updated_at = datetime.now(timezone.utc).isoformat()
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': file_item['migration_id']
            },
            UpdateExpression='SET #status = :status, updated_at = :updated_at',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':status': 'processing',
                ':updated_at': updated_at
            }
        )
        
        # Get original file from S3
        file_content = s3_client.get_object(
            Bucket=etl_bucket_name,
            Key=file_item['file_path']
        )['Body'].read().decode('utf-8')
        
        # Load preprocessing rules if they exist
        rules = []
        if 'rules_path' in file_item:
            try:
                rules_content = s3_client.get_object(
                    Bucket=etl_bucket_name,
                    Key=file_item['rules_path']
                )['Body'].read().decode('utf-8')
                rules_data = json.loads(rules_content)
                rules = rules_data.get('rules', [])
            except s3_client.exceptions.NoSuchKey:
                print(f"[DEBUG] No rules file found, processing without rules")
        
        # Load data into pandas DataFrame for efficient processing
        df = pd.read_csv(io.StringIO(file_content))
        
        # Trim whitespace from column names
        df.columns = df.columns.str.strip()
        
        # Apply rules if any exist
        if rules:
            print(f"[DEBUG] Applying {len(rules)} rules to data")
            df = apply_preprocessing_rules_pandas(df, rules)
        else:
            print(f"[DEBUG] No rules to apply, using data as-is")
        
        # Convert back to CSV
        processed_content = df.to_csv(index=False)
        
        # Save processed file to S3
        processed_filename = f"processed_{file_id}_{file_item['file_name']}"
        processed_path = f"{file_item['migration_id']}/source/{processed_filename}"
        
        s3_client.put_object(
            Bucket=etl_bucket_name,
            Key=processed_path,
            Body=processed_content,
            ContentType='text/csv'
        )
        
        # Update file record with processed path and status
        source_table.update_item(
            Key={
                'file_id': file_id,
                'migration_id': file_item['migration_id']
            },
            UpdateExpression='SET #status = :status, processed_path = :processed_path, updated_at = :updated_at',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':status': 'processed',
                ':processed_path': processed_path,
                ':updated_at': updated_at
            }
        )
        
        # Store processed file location in ExecutionMetadata table
        try:
            execution_metadata_table_name = 'SmartetlProto-ExecutionMetadata'
            execution_metadata_table = dynamodb.Table(execution_metadata_table_name)
            
            # Extract source table name from filename (remove .csv extension)
            source_table_name = file_item['file_name'].replace('.csv', '').lower()
            
            # Create metadata record
            metadata_item = {
                'migration_id': file_item['migration_id'],
                'etl_file_name': f"{source_table_name}_etl.py",  # Predicted ETL file name
                'source_file_id': file_id,
                'source_table_name': source_table_name,
                'target_table_name': source_table_name,  # Will be updated during code generation
                'processed_file_path': f"s3://{etl_bucket_name}/{processed_path}",
                'original_file_path': f"s3://{etl_bucket_name}/{file_item['file_path']}",
                'created_at': updated_at
            }
            
            execution_metadata_table.put_item(Item=metadata_item)
            print(f"[DEBUG] Stored ExecutionMetadata: {source_table_name} -> {processed_path}")
            
        except Exception as e:
            print(f"[DEBUG] Failed to store ExecutionMetadata (non-critical): {str(e)}")
            # Don't fail the processing if metadata storage fails
        
        # Clean the sample data for JSON serialization (handle NaN, inf values)
        sample_df = df.head(10).replace([float('nan'), float('inf'), float('-inf')], None)
        
        return {
            "message": "File processed successfully", 
            "processed_path": processed_path,
            "rules_applied": len(rules),
            "rows_processed": len(df),
            "processed_sample": sample_df.to_dict('records')  # First 10 rows of processed data
        }
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in process_file_data: {str(e)}")
        # Update status to error if processing fails
        try:
            source_table.update_item(
                Key={
                    'file_id': file_id,
                    'migration_id': file_item['migration_id']
                },
                UpdateExpression='SET #status = :status, updated_at = :updated_at',
                ExpressionAttributeNames={'#status': 'status'},
                ExpressionAttributeValues={
                    ':status': 'error',
                    ':updated_at': datetime.now(timezone.utc).isoformat()
                }
            )
        except:
            pass
        raise HTTPException(status_code=500, detail=f"Failed to process file: {str(e)}")

def apply_preprocessing_rules_pandas(df, rules):
    """Apply preprocessing rules using pandas for better performance"""
    df = df.copy()
    
    for rule in rules:
        if not rule.get('enabled', True):
            continue
            
        rule_type = rule.get('rule_type')
        column_target = rule.get('column_target')
        parameters = rule.get('parameters', {})
        
        if column_target not in df.columns:
            continue
            
        print(f"[DEBUG] Applying rule {rule_type} to column {column_target}")
        
        if rule_type == 'null_replacement':
            new_value = parameters.get('new_value', '')
            df[column_target] = df[column_target].fillna(new_value)
            df[column_target] = df[column_target].replace('', new_value)
                    
        elif rule_type == 'text_cleaning':
            operation = parameters.get('operation', 'strip')
            if operation == 'lowercase':
                df[column_target] = df[column_target].astype(str).str.lower()
            elif operation == 'uppercase':
                df[column_target] = df[column_target].astype(str).str.upper()
            elif operation == 'strip':
                df[column_target] = df[column_target].astype(str).str.strip()
                        
        elif rule_type == 'data_conversion':
            data_type = parameters.get('data_type', 'string')
            try:
                if data_type == 'integer':
                    df[column_target] = pd.to_numeric(df[column_target], errors='coerce').astype('Int64')
                elif data_type == 'float':
                    df[column_target] = pd.to_numeric(df[column_target], errors='coerce')
                elif data_type == 'string':
                    df[column_target] = df[column_target].astype(str)
            except Exception:
                # Keep original values if conversion fails
                pass
                
        elif rule_type == 'pandas_apply':
            pre_code = parameters.get('pre_code', '')
            code = parameters.get('code', '')
            if code and column_target:
                try:
                    # Combine pre-code and apply code to share namespace
                    import textwrap
                    combined_code = textwrap.dedent(f"""
                    {pre_code}
                    df['{column_target}'] = df['{column_target}'].apply({code})
                    """).strip()
                    exec(combined_code)
                except Exception as e:
                    print(f"[DEBUG] Error executing pandas apply code: {str(e)}")
                    # Keep original values if execution fails
                    pass
    
    return df

@router.get("/schema/{migration_id}")
async def get_yaml_schema(migration_id: str, request: Request):
    """Get existing YAML schema for a migration"""
    print(f"[DEBUG] get_yaml_schema called for migration_id: {migration_id}")
    
    current_user: User = request.state.current_user
    
    if not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Storage not configured")
    
    try:
        schema_path = f"{migration_id}/source/schema_{migration_id}.yaml"
        
        # Load schema from S3
        schema_content = s3_client.get_object(
            Bucket=etl_bucket_name,
            Key=schema_path
        )['Body'].read().decode('utf-8')
        
        import yaml
        schema_data = yaml.safe_load(schema_content)
        
        return {"analysis": schema_data}
        
    except s3_client.exceptions.NoSuchKey:
        raise HTTPException(status_code=404, detail="Schema not found for this migration")
    except Exception as e:
        print(f"[DEBUG] Exception in get_yaml_schema: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to load schema: {str(e)}")

@router.post("/generate-schema/{migration_id}")
async def generate_yaml_schema(migration_id: str, request: Request):
    """Generate YAML schema for all processed files in a migration"""
    print(f"[DEBUG] generate_yaml_schema called for migration_id: {migration_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get all files for this migration
        response = source_table.scan(
            FilterExpression='migration_id = :migration_id',
            ExpressionAttributeValues={':migration_id': migration_id}
        )
        
        files = response.get('Items', [])
        if not files:
            raise HTTPException(status_code=404, detail="No files found for migration")
        
        # Check if all files are processed
        unprocessed_files = [f for f in files if f.get('status') != 'processed']
        if unprocessed_files:
            raise HTTPException(status_code=400, detail="Not all files are processed")
        
        # Generate YAML schema
        import yaml
        from datetime import datetime
        
        schema = {
            'schema_id': migration_id,
            'name': f'Migration_{migration_id[:8]}',
            'description': f'Generated schema for migration {migration_id}',
            'created_at': datetime.now().isoformat(),
            'updated_at': datetime.now().isoformat(),
            'processing_order': [],
            'tables': []
        }
        
        # Process each file to create table definitions
        for file_item in files:
            if 'analysis_path' not in file_item:
                continue
                
            # Get analysis data
            analysis_content = s3_client.get_object(
                Bucket=etl_bucket_name,
                Key=file_item['analysis_path']
            )['Body'].read().decode('utf-8')
            
            analysis_data = json.loads(analysis_content)
            
            # Create table definition
            table_def = {
                'table_id': f"table_{file_item['file_id']}",
                'name': file_item['file_name'].replace('.csv', ''),
                'description': f"Imported from CSV with {analysis_data['analysis']['row_count']} rows",
                'columns': [],
                'relationships': [],
                'constraints': {
                    'require_primary_key': False,
                    'allow_duplicates': True,
                    'unique_constraints': []
                }
            }
            
            # Add columns from analysis
            for i, col in enumerate(analysis_data['analysis']['columns']):
                column_def = {
                    'column_id': f"col_{file_item['file_id']}_{i}",
                    'name': trim_column_name(col['name']),
                    'type': col['data_type'],
                    'description': f"Inferred as {col['data_type']} (100% confidence)",
                    'nullable': col['null_count'] > 0,
                    'mandatory': col['null_count'] == 0,
                    'default_value': None,
                    'constraints': {
                        'primary_key': i == 0,  # First column as PK for demo
                        'foreign_key': False,
                        'unique': col['unique_count'] == analysis_data['analysis']['row_count'],
                        'not_null': False,
                        'min_value': None,
                        'max_value': None,
                        'pattern': None,
                        'check_constraint': None
                    }
                }
                table_def['columns'].append(column_def)
            
            schema['tables'].append(table_def)
            schema['processing_order'].append(table_def['table_id'])
        
        # Save YAML schema to S3
        yaml_content = yaml.dump(schema, default_flow_style=False, sort_keys=False)
        schema_filename = f"schema_{migration_id}.yaml"
        schema_path = f"{migration_id}/source/{schema_filename}"
        
        s3_client.put_object(
            Bucket=etl_bucket_name,
            Key=schema_path,
            Body=yaml_content,
            ContentType='application/x-yaml'
        )
        
        return {
            "message": "YAML schema generated successfully",
            "schema_path": schema_path,
            "tables_count": len(schema['tables'])
        }
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in generate_yaml_schema: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to generate schema: {str(e)}")

@router.get("/processed/{file_id}")
async def get_processed_data(file_id: str, request: Request):
    """Get processed data for a file"""
    print(f"[DEBUG] get_processed_data called for file_id: {file_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get file record from DynamoDB
        response = source_table.scan(
            FilterExpression='file_id = :file_id',
            ExpressionAttributeValues={':file_id': file_id}
        )
        
        items = response.get('Items', [])
        if not items:
            raise HTTPException(status_code=404, detail="File not found")
        
        file_item = items[0]
        
        # Check if file has been processed
        if file_item.get('status') != 'processed' or 'processed_path' not in file_item:
            raise HTTPException(status_code=404, detail="Processed data not found for this file")
        
        # Get processed data from S3
        processed_content = s3_client.get_object(
            Bucket=etl_bucket_name,
            Key=file_item['processed_path']
        )['Body'].read().decode('utf-8')
        
        # Parse CSV and return first 10 rows as sample
        import csv
        import io
        csv_reader = csv.DictReader(io.StringIO(processed_content))
        rows = list(csv_reader)
        
        return {
            "file_id": file_id,
            "file_name": file_item['file_name'],
            "processed_sample": rows[:10],  # First 10 rows
            "total_rows": len(rows)
        }
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in get_processed_data: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get processed data: {str(e)}")

@router.delete("/migration/{migration_id}")
async def delete_migration_data(migration_id: str, request: Request):
    """Delete all source data for a migration"""
    print(f"[DEBUG] delete_migration_data called for migration_id: {migration_id}")
    
    current_user: User = request.state.current_user
    
    if not source_table or not etl_bucket_name:
        raise HTTPException(status_code=500, detail="Database or storage not configured")
    
    try:
        # Get all files for this migration
        response = source_table.scan(
            FilterExpression='migration_id = :migration_id',
            ExpressionAttributeValues={':migration_id': migration_id}
        )
        
        files = response.get('Items', [])
        
        # Delete all DynamoDB records for this migration
        for file_item in files:
            source_table.delete_item(
                Key={
                    'file_id': file_item['file_id'],
                    'migration_id': migration_id
                }
            )
        
        # Delete all S3 objects for this migration
        s3_objects_to_delete = []
        paginator = s3_client.get_paginator('list_objects_v2')
        
        for page in paginator.paginate(Bucket=etl_bucket_name, Prefix=f"{migration_id}/"):
            if 'Contents' in page:
                for obj in page['Contents']:
                    s3_objects_to_delete.append({'Key': obj['Key']})
        
        # Delete S3 objects in batches
        if s3_objects_to_delete:
            # S3 delete_objects can handle up to 1000 objects at once
            for i in range(0, len(s3_objects_to_delete), 1000):
                batch = s3_objects_to_delete[i:i+1000]
                s3_client.delete_objects(
                    Bucket=etl_bucket_name,
                    Delete={'Objects': batch}
                )
        
        return {
            "message": "Migration data deleted successfully",
            "files_deleted": len(files),
            "s3_objects_deleted": len(s3_objects_to_delete)
        }
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[DEBUG] Exception in delete_migration_data: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to delete migration data: {str(e)}")

@router.post("/ai-analysis/{migration_id}")
async def start_ai_analysis(migration_id: str, analysis_request: AIAnalysisRequest, request: Request):
    """Start AI analysis of source data vs target schema"""
    current_user: User = request.state.current_user
    
    print(f"🚀 [AI-ANALYSIS] Starting AI analysis for migration_id: {migration_id}")
    print(f"👤 [AI-ANALYSIS] User: {current_user.name} ({current_user.id})")
    print(f"📝 [AI-ANALYSIS] User context length: {len(analysis_request.user_context)} chars")
    print(f"⚙️ [AI-ANALYSIS] GenAI enabled: {config.enable_genai}")
    
    if not config.enable_genai:
        print(f"❌ [AI-ANALYSIS] AI analysis is disabled in config")
        raise HTTPException(status_code=400, detail="AI analysis is disabled")
    
    try:
        
        # Check for existing running job
        print(f"🔍 [AI-ANALYSIS] Checking for existing running jobs")
        if ai_analysis_jobs_table:
            existing_jobs = ai_analysis_jobs_table.scan(
                FilterExpression='migration_id = :migration_id AND #status = :status',
                ExpressionAttributeNames={'#status': 'status'},
                ExpressionAttributeValues={
                    ':migration_id': migration_id,
                    ':status': 'RUNNING'
                }
            )
            
            if existing_jobs.get('Items'):
                existing_job = existing_jobs['Items'][0]
                print(f"⏳ [AI-ANALYSIS] Found existing running job: {existing_job['job_id']}")
                return {'job_id': existing_job['job_id'], 'status': 'RUNNING'}
            else:
                print(f"✅ [AI-ANALYSIS] No existing running jobs found")
        else:
            print(f"⚠️ [AI-ANALYSIS] AI analysis jobs table not configured")
        
        job_id = str(uuid.uuid4())
        print(f"🆔 [AI-ANALYSIS] Generated job_id: {job_id}")
        
        # Create job record
        if ai_analysis_jobs_table:
            print(f"💾 [AI-ANALYSIS] Creating job record in DynamoDB")
            ai_analysis_jobs_table.put_item(
                Item={
                    'job_id': job_id,
                    'migration_id': migration_id,
                    'status': 'RUNNING',
                    'created_at': datetime.now(timezone.utc).isoformat(),
                    'user_id': current_user.id,
                    'user_context': analysis_request.user_context
                }
            )
            print(f"✅ [AI-ANALYSIS] Job record created successfully")
        else:
            print(f"⚠️ [AI-ANALYSIS] AI analysis jobs table not configured, skipping job record")
        
        # Start background analysis
        print(f"🔄 [AI-ANALYSIS] Starting background analysis task")
        import asyncio
        asyncio.create_task(process_ai_analysis_async(job_id, migration_id, analysis_request.user_context))
        print(f"✅ [AI-ANALYSIS] Background task started successfully")
        
        return {'job_id': job_id, 'status': 'RUNNING'}
        
    except Exception as e:
        print(f"❌ [AI-ANALYSIS] Failed to start AI analysis: {str(e)}")
        import traceback
        print(f"📋 [AI-ANALYSIS] Full traceback: {traceback.format_exc()}")
        raise HTTPException(status_code=500, detail=f"Failed to start AI analysis: {str(e)}")

@router.get("/ai-analysis/status/{job_id}")
async def get_ai_analysis_status(job_id: str, request: Request):
    """Get status of AI analysis job"""
    current_user: User = request.state.current_user
    
    try:
        if not ai_analysis_jobs_table:
            raise HTTPException(status_code=500, detail="AI analysis not configured")
            
        response = ai_analysis_jobs_table.get_item(Key={'job_id': job_id})
        
        if 'Item' not in response:
            raise HTTPException(status_code=404, detail="Job not found")
            
        job = response['Item']
        return {
            'job_id': job_id,
            'status': job['status'],
            'created_at': job.get('created_at'),
            'completed_at': job.get('completed_at'),
            'error': job.get('error')
        }
        
    except Exception as e:
        print(f"[ERROR] Failed to get AI analysis status: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get AI analysis status: {str(e)}")

@router.get("/ai-analysis/{migration_id}")
async def get_ai_analysis_result(migration_id: str, request: Request):
    """Get AI analysis result for a migration"""
    current_user: User = request.state.current_user
    
    try:
        if not etl_bucket_name:
            raise HTTPException(status_code=500, detail="Storage not configured")
        
        # Load analysis from S3
        analysis_path = f"{migration_id}/source/ai-analysis.json"
        
        try:
            analysis_content = s3_client.get_object(
                Bucket=etl_bucket_name,
                Key=analysis_path
            )['Body'].read().decode('utf-8')
            
            analysis_data = json.loads(analysis_content)
            return analysis_data
            
        except s3_client.exceptions.NoSuchKey:
            raise HTTPException(status_code=404, detail="AI analysis not found for this migration")
        
    except HTTPException:
        raise
    except Exception as e:
        print(f"[ERROR] Failed to get AI analysis result: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get AI analysis result: {str(e)}")

async def process_ai_analysis_async(job_id: str, migration_id: str, user_context: str):
    """Background process for AI analysis"""
    try:
        print(f"🔄 [AI-BACKGROUND] Starting AI analysis process")
        print(f"🆔 [AI-BACKGROUND] Job ID: {job_id}")
        print(f"📁 [AI-BACKGROUND] Migration ID: {migration_id}")
        print(f"📝 [AI-BACKGROUND] User context: {len(user_context)} chars")
        
        # Load source data
        print(f"📊 [AI-BACKGROUND] Loading source data for analysis")
        source_data = await load_source_data_for_analysis(migration_id)
        if not source_data:
            print(f"❌ [AI-BACKGROUND] No source data found")
            update_ai_job_status(job_id, 'FAILED', error="No source data found")
            return
        print(f"✅ [AI-BACKGROUND] Source data loaded: {len(source_data.get('tables', []))} tables")
        
        # Load target schema
        print(f"🎯 [AI-BACKGROUND] Loading target schema for analysis")
        target_schema = await load_target_schema_for_analysis(migration_id)
        if not target_schema:
            print(f"❌ [AI-BACKGROUND] No target schema found")
            update_ai_job_status(job_id, 'FAILED', error="No target schema found")
            return
        print(f"✅ [AI-BACKGROUND] Target schema loaded: {len(target_schema.get('tables', []))} tables")
        
        # Perform AI analysis
        print(f"🤖 [AI-BACKGROUND] Initializing Bedrock client")
        bedrock_client = BedrockAnalysisClient()
        print(f"🔍 [AI-BACKGROUND] Starting data compatibility analysis")
        analysis_result = bedrock_client.analyze_data_compatibility(
            source_data, target_schema, user_context
        )
        print(f"✅ [AI-BACKGROUND] Analysis completed with score: {analysis_result.get('overall_score', 'unknown')}")
        
        # Add metadata
        print(f"📋 [AI-BACKGROUND] Adding metadata to analysis result")
        analysis_result['job_id'] = job_id
        analysis_result['migration_id'] = migration_id
        analysis_result['created_at'] = datetime.now(timezone.utc).isoformat()
        analysis_result['user_context'] = user_context
        
        # Save analysis to S3
        analysis_path = f"{migration_id}/source/ai-analysis.json"
        print(f"💾 [AI-BACKGROUND] Saving analysis to S3: {analysis_path}")
        s3_client.put_object(
            Bucket=etl_bucket_name,
            Key=analysis_path,
            Body=json.dumps(analysis_result, indent=2),
            ContentType='application/json'
        )
        print(f"✅ [AI-BACKGROUND] Analysis saved to S3 successfully")
        
        print(f"🎉 [AI-BACKGROUND] AI analysis completed successfully")
        update_ai_job_status(job_id, 'COMPLETED')
        
    except Exception as e:
        print(f"❌ [AI-BACKGROUND] AI analysis failed: {str(e)}")
        import traceback
        print(f"📋 [AI-BACKGROUND] Full traceback: {traceback.format_exc()}")
        update_ai_job_status(job_id, 'FAILED', error=str(e))

async def load_source_data_for_analysis(migration_id: str) -> Optional[dict]:
    """Load actual source data from uploaded files for AI analysis"""
    print(f"📊 [LOAD-SOURCE] Loading source data for migration: {migration_id}")
    try:
        # Get all uploaded files for this migration
        files_response = source_table.scan(
            FilterExpression='migration_id = :migration_id',
            ExpressionAttributeValues={':migration_id': migration_id}
        )
        
        files = files_response.get('Items', [])
        print(f"📁 [LOAD-SOURCE] Found {len(files)} files for migration")
        if not files:
            print(f"❌ [LOAD-SOURCE] No files found for migration")
            return None
        
        # Build source data structure from actual uploaded files
        source_data = {'tables': []}
        print(f"🔨 [LOAD-SOURCE] Building source data structure from uploaded files")
        
        for file_item in files:
            if file_item.get('status') not in ['uploaded', 'analyzed', 'processing', 'processed', 'reprocessing']:
                print(f"⚠️ [LOAD-SOURCE] Skipping file {file_item.get('file_name', 'unknown')} - status: {file_item.get('status')}")
                continue
            
            print(f"📊 [LOAD-SOURCE] Processing file: {file_item.get('file_name', 'unknown')}")
            
            # Load actual file data from S3
            try:
                # Use processed file if available, otherwise use original
                file_path = file_item.get('processed_path', file_item.get('file_path'))
                if not file_path:
                    print(f"❌ [LOAD-SOURCE] No file path found for {file_item.get('file_name', 'unknown')}")
                    continue
                
                print(f"📄 [LOAD-SOURCE] Loading file from: {file_path}")
                file_content = s3_client.get_object(
                    Bucket=etl_bucket_name,
                    Key=file_path
                )['Body'].read().decode('utf-8')
                
                # Parse CSV data
                import csv
                import io
                csv_reader = csv.DictReader(io.StringIO(file_content))
                rows = list(csv_reader)
                
                if not rows:
                    print(f"⚠️ [LOAD-SOURCE] File {file_item.get('file_name', 'unknown')} is empty")
                    continue
                
                print(f"✅ [LOAD-SOURCE] Loaded {len(rows)} rows from {file_item.get('file_name', 'unknown')}")
                
                # Analyze columns from actual data
                columns = []
                for i, column_name in enumerate(rows[0].keys()):
                    column_name = column_name.strip()
                    if not column_name:
                        continue
                    
                    column_values = [row.get(column_name, '') for row in rows]
                    non_empty_values = [v for v in column_values if v and str(v).strip()]
                    
                    # Get sample values (limit to reduce tokens)
                    sample_values = list(set([str(v) for v in non_empty_values[:20] if v]))[:3]
                    
                    # Determine data type
                    data_type = "string"
                    if non_empty_values:
                        try:
                            [float(v) for v in non_empty_values[:10]]
                            data_type = "number"
                        except:
                            pass
                    
                    # Calculate data quality metrics
                    completeness = (len(non_empty_values) / len(column_values)) * 100 if column_values else 0
                    uniqueness = (len(set(column_values)) / len(column_values)) * 100 if column_values else 0
                    
                    column_info = {
                        'name': column_name,
                        'type': data_type,
                        'null_count': len(column_values) - len(non_empty_values),
                        'unique_count': len(set(column_values)),
                        'completeness_pct': round(completeness, 1),
                        'uniqueness_pct': round(uniqueness, 1),
                        'sample_values': sample_values  # Only 3 samples to minimize tokens
                    }
                    columns.append(column_info)
                
                table_data = {
                    'name': file_item['file_name'].replace('.csv', ''),
                    'row_count': len(rows),
                    'columns': columns,
                    'sample_data': rows[:3]  # Only 3 rows to minimize tokens
                }
                source_data['tables'].append(table_data)
                print(f"✅ [LOAD-SOURCE] Added table: {table_data['name']} ({table_data['row_count']} rows, {len(table_data['columns'])} columns)")
                
            except Exception as e:
                print(f"❌ [LOAD-SOURCE] Failed to load file {file_item.get('file_name', 'unknown')}: {str(e)}")
                continue
        
        if not source_data['tables']:
            print(f"❌ [LOAD-SOURCE] No valid source data tables found")
            return None
        
        print(f"🎉 [LOAD-SOURCE] Source data structure built with {len(source_data['tables'])} tables")
        return source_data
        
    except Exception as e:
        print(f"❌ [LOAD-SOURCE] Failed to load source data: {str(e)}")
        import traceback
        print(f"📋 [LOAD-SOURCE] Full traceback: {traceback.format_exc()}")
        return None

async def load_target_schema_for_analysis(migration_id: str) -> Optional[dict]:
    """Load target schema for AI analysis"""
    print(f"🎯 [LOAD-TARGET] Loading target schema for migration: {migration_id}")
    try:
        # First try to get migration details if tables are configured
        if migration_table and schema_table:
            print(f"📋 [LOAD-TARGET] Getting migration details from table")
            migration_response = migration_table.scan(
                FilterExpression='id = :id',
                ExpressionAttributeValues={':id': migration_id}
            )
            
            items = migration_response.get('Items', [])
            if items:
                migration = items[0]
                print(f"✅ [LOAD-TARGET] Migration found: {list(migration.keys())}")
                
                # Check if migration has embedded target schema
                if 'target_schema' in migration:
                    print(f"✅ [LOAD-TARGET] Using embedded target schema from migration")
                    return migration['target_schema']
                
                # Try to load from schema table if schema_id exists
                schema_id = migration.get('schema_id')
                if schema_id:
                    print(f"🆔 [LOAD-TARGET] Schema ID: {schema_id}")
                    schema_response = schema_table.scan(
                        FilterExpression='schema_id = :schema_id',
                        ExpressionAttributeValues={':schema_id': schema_id}
                    )
                    
                    schema_items = schema_response.get('Items', [])
                    if schema_items:
                        schema_item = schema_items[0]
                        s3_key = schema_item.get('s3_key')
                        if s3_key:
                            print(f"🔑 [LOAD-TARGET] Loading from S3: {s3_key}")
                            schema_bucket_name = os.environ.get('SCHEMA_BUCKET', etl_bucket_name)
                            schema_s3_response = s3_client.get_object(Bucket=schema_bucket_name, Key=s3_key)
                            target_schema = json.loads(schema_s3_response['Body'].read().decode('utf-8'))
                            print(f"✅ [LOAD-TARGET] Schema loaded from S3 with {len(target_schema.get('tables', []))} tables")
                            return target_schema
        
        # No fallback - require proper target schema
        print(f"❌ [LOAD-TARGET] No target schema found and no fallback available")
        
        return None
        
    except Exception as e:
        print(f"❌ [LOAD-TARGET] Failed to load target schema: {str(e)}")
        import traceback
        print(f"📋 [LOAD-TARGET] Full traceback: {traceback.format_exc()}")
        return None

def update_ai_job_status(job_id: str, status: str, error: str = None):
    """Update AI analysis job status in DynamoDB"""
    print(f"📝 [JOB-STATUS] Updating job {job_id} to status: {status}")
    try:
        if not ai_analysis_jobs_table:
            print(f"⚠️ [JOB-STATUS] AI analysis jobs table not configured")
            return
            
        update_data = {
            'status': status,
            'updated_at': datetime.now(timezone.utc).isoformat()
        }
        
        if status == 'COMPLETED':
            update_data['completed_at'] = datetime.now(timezone.utc).isoformat()
        elif status == 'FAILED' and error:
            update_data['error'] = error
            
        # Handle reserved keywords
        expression_attribute_names = {}
        expression_parts = []
        
        for k in update_data.keys():
            if k in ['status', 'error']:  # Both are reserved keywords
                expression_attribute_names[f'#{k}'] = k
                expression_parts.append(f'#{k} = :{k}')
            else:
                expression_parts.append(f'{k} = :{k}')
        
        update_params = {
            'Key': {'job_id': job_id},
            'UpdateExpression': 'SET ' + ', '.join(expression_parts),
            'ExpressionAttributeValues': {f':{k}': v for k, v in update_data.items()}
        }
        
        if expression_attribute_names:
            update_params['ExpressionAttributeNames'] = expression_attribute_names
            
        ai_analysis_jobs_table.update_item(**update_params)
        print(f"✅ [JOB-STATUS] Job status updated successfully")
        
    except Exception as e:
        print(f"❌ [JOB-STATUS] Failed to update AI job status: {str(e)}")
        import traceback
        print(f"📋 [JOB-STATUS] Full traceback: {traceback.format_exc()}")
        print(f"📋 [JOB-STATUS] Update data was: {update_data}")
        print(f"📋 [JOB-STATUS] Expression parts: {expression_parts}")
        print(f"📋 [JOB-STATUS] Attribute names: {expression_attribute_names}")
