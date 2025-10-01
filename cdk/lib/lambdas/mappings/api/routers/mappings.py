import os
import uuid
import json
import yaml
from datetime import datetime, timezone
from fastapi import APIRouter, HTTPException, Request
from typing import List, Dict, Any, Optional
from pydantic import BaseModel
from api.schema.user import User
from api.utilities.auth import get_current_user
from api.utilities.bedrock_client import BedrockMappingClient
from api.utilities.config import config, aws_client_factory



class PromptOptimizationRequest(BaseModel):
    prompt: str

class PromptOptimizationRequest(BaseModel):
    prompt: str

router = APIRouter()

# AWS clients using Service Factory (production-first approach)
s3_client = aws_client_factory.create_s3_client()
dynamodb = aws_client_factory.create_dynamodb_resource()
ETL_BUCKET = config.etl_bucket
SCHEMA_BUCKET = config.schema_bucket
MIGRATION_TABLE = config.migration_table
SCHEMA_TABLE = config.schema_table
MAPPING_JOBS_TABLE = config.mapping_jobs_table
ENABLE_GENAI = config.enable_genai

class MappingConfig(BaseModel):
    migration_id: str
    name: str
    description: str
    source_schema: str
    target_schema: str
    created_at: str
    table_mappings: Dict[str, Any]
    global_python_code: Optional[str] = ""
    natural_language_context: Optional[str] = ""
    
    class Config:
        extra = "allow"



@router.post("/{migration_id}/save")
async def save_mappings(migration_id: str, mapping_config: MappingConfig, request: Request):
    """Save mapping configuration as YAML to S3"""
    current_user: User = request.state.current_user
    try:
        # Convert to YAML
        yaml_content = yaml.dump(mapping_config.dict(), default_flow_style=False, sort_keys=False)
        
        # S3 key path
        s3_key = f"{migration_id}/mapping/mappings.yaml"
        
        # Save to S3
        s3_client.put_object(
            Bucket=ETL_BUCKET,
            Key=s3_key,
            Body=yaml_content,
            ContentType='application/x-yaml'
        )
        
        return {"message": "Mappings saved successfully", "s3_key": s3_key}
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to save mappings: {str(e)}")

@router.get("/{migration_id}/load")
async def load_mappings(migration_id: str, request: Request):
    """Load mapping configuration from S3"""
    current_user: User = request.state.current_user
    try:
        # S3 key path
        s3_key = f"{migration_id}/mapping/mappings.yaml"
        
        # Load from S3
        response = s3_client.get_object(Bucket=ETL_BUCKET, Key=s3_key)
        yaml_content = response['Body'].read().decode('utf-8')
        
        # Parse YAML
        mapping_config = yaml.safe_load(yaml_content)
        
        return mapping_config
        
    except Exception as e:
        if 'NoSuchKey' in str(e) or 'AccessDenied' in str(e):
            raise HTTPException(status_code=404, detail="No mappings found for this migration")
        raise HTTPException(status_code=500, detail=f"Failed to load mappings: {str(e)}")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to load mappings: {str(e)}")

@router.post("/validate/{migration_id}")
async def validate_mappings(migration_id: str, mapping_config: MappingConfig, request: Request):
    """Validate mapping configuration"""
    current_user: User = request.state.current_user
    try:
        validation_results = {}
        total_valid = 0
        total_mappings = 0
        
        for table_name, table_mapping in mapping_config.table_mappings.items():
            field_mappings = table_mapping.get('field_mappings', [])
            table_results = []
            
            for mapping in field_mappings:
                mapping_type = mapping.get('mapping_type', 'direct')
                is_valid = validate_single_mapping(mapping)
                issues = get_mapping_issues(mapping) if not is_valid else []
                
                table_results.append({
                    'target_field': mapping.get('target_field', ''),
                    'is_valid': is_valid,
                    'issues': issues
                })
                
                if is_valid:
                    total_valid += 1
                total_mappings += 1
            
            validation_results[table_name] = table_results
        
        score = (total_valid / total_mappings * 100) if total_mappings > 0 else 0
        
        return {
            'validation_score': score,
            'total_valid': total_valid,
            'total_mappings': total_mappings,
            'results': validation_results
        }
        
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to validate mappings: {str(e)}")

def validate_single_mapping(mapping: Dict[str, Any]) -> bool:
    """Validate a single mapping based on its type"""
    mapping_type = mapping.get('mapping_type', 'direct')
    
    if mapping_type == 'constant':
        return mapping.get('transformation_rule', '') != ''
    elif mapping_type == 'natural_language':
        return mapping.get('transformation_rule', '') != ''
    elif mapping_type == 'table_function':
        return (mapping.get('source_table_id', '') != '' and 
                mapping.get('transformation_rule', '') != '')
    elif mapping_type == 'ignore':
        return True  # Ignore mappings are always valid
    else:  # direct, transformation
        return (mapping.get('source_table_id', '') != '' and 
                mapping.get('source_column_id', '') != '')

def get_mapping_issues(mapping: Dict[str, Any]) -> List[str]:
    """Get validation issues for a mapping"""
    mapping_type = mapping.get('mapping_type', 'direct')
    issues = []
    
    if mapping_type == 'constant':
        if not mapping.get('transformation_rule', ''):
            issues.append('Constant value is required')
    elif mapping_type == 'natural_language':
        if not mapping.get('transformation_rule', ''):
            issues.append('Natural language description is required')
    elif mapping_type == 'table_function':
        if not mapping.get('source_table_id', ''):
            issues.append('Source table is required')
        if not mapping.get('transformation_rule', ''):
            issues.append('Python code is required')
    elif mapping_type == 'ignore':
        pass  # No validation needed for ignore
    else:  # direct, transformation
        if not mapping.get('source_table_id', ''):
            issues.append('Source table is required')
        if not mapping.get('source_column_id', ''):
            issues.append('Source column is required')
    
    return issues

@router.post("/generate/{migration_id}")
async def start_mapping_generation(migration_id: str, request: Request):
    """Start asynchronous mapping generation job"""
    current_user: User = request.state.current_user
    
    try:
        print(f"[DEBUG] Starting mapping generation for migration_id: {migration_id}")
        
        # Check if there's already a running job for this migration
        jobs_table = dynamodb.Table(MAPPING_JOBS_TABLE)
        existing_jobs = jobs_table.scan(
            FilterExpression='migration_id = :migration_id AND #status = :status',
            ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={
                ':migration_id': migration_id,
                ':status': 'RUNNING'
            }
        )
        
        if existing_jobs.get('Items'):
            existing_job = existing_jobs['Items'][0]
            print(f"[DEBUG] Found existing running job: {existing_job['job_id']}")
            return {'job_id': existing_job['job_id'], 'status': 'RUNNING'}
        
        job_id = str(uuid.uuid4())
        print(f"[DEBUG] Generated job_id: {job_id}")
        
        # Create job record
        print(f"[DEBUG] Creating job record in table: {MAPPING_JOBS_TABLE}")
        jobs_table.put_item(
            Item={
                'job_id': job_id,
                'migration_id': migration_id,
                'status': 'RUNNING',
                'created_at': datetime.now(timezone.utc).isoformat(),
                'user_id': current_user.id
            }
        )
        print(f"[DEBUG] Job record created successfully")
        
        # Start background task using create_task
        print(f"[DEBUG] Starting background mapping generation process")
        import asyncio
        asyncio.create_task(process_mapping_generation_async(job_id, migration_id))
        
        return {'job_id': job_id, 'status': 'RUNNING'}
        
    except Exception as e:
        print(f"[ERROR] Failed to start mapping generation: {str(e)}")
        import traceback
        print(f"[ERROR] Traceback: {traceback.format_exc()}")
        raise HTTPException(status_code=500, detail=f"Failed to start mapping generation: {str(e)}")

@router.get("/generate/status/{job_id}")
async def get_mapping_generation_status(job_id: str, request: Request):
    """Get status of mapping generation job"""
    current_user: User = request.state.current_user
    
    try:
        jobs_table = dynamodb.Table(MAPPING_JOBS_TABLE)
        response = jobs_table.get_item(Key={'job_id': job_id})
        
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
        print(f"[ERROR] Failed to get job status: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to get job status: {str(e)}")

async def process_mapping_generation_async(job_id: str, migration_id: str):
    """Background process for generating mappings"""
    print(f"[DEBUG] ENTERED process_mapping_generation function")
    print(f"[DEBUG] job_id: {job_id}, migration_id: {migration_id}")
    try:
        print(f"[DEBUG] Starting mapping generation process for job_id: {job_id}, migration_id: {migration_id}")
        
        # Load source schema from S3
        try:
            source_key = f"{migration_id}/source/schema_{migration_id}.yaml"
            print(f"[DEBUG] Loading source schema from: {source_key}")
            source_response = s3_client.get_object(Bucket=ETL_BUCKET, Key=source_key)
            source_schema = yaml.safe_load(source_response['Body'].read().decode('utf-8'))
        except Exception as e:
            print(f"[ERROR] Source schema loading failed: {str(e)}")
            update_job_status(job_id, 'FAILED', error=f"Source schema not found: {str(e)}")
            return
        # Get target schema from migration metadata
        try:
            migration_table = dynamodb.Table(MIGRATION_TABLE)
            migration_response = migration_table.scan(
                FilterExpression='id = :id',
                ExpressionAttributeValues={':id': migration_id}
            )
            
            items = migration_response.get('Items', [])
            if not items:
                raise HTTPException(status_code=404, detail="Migration not found")
                
            migration = items[0]
            schema_id = migration.get('schema_id')
            
            if not schema_id:
                raise HTTPException(status_code=400, detail="Migration has no associated schema")
                
            # Get target schema from schema table and S3
            schema_table = dynamodb.Table(SCHEMA_TABLE)
            schema_response = schema_table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            schema_items = schema_response.get('Items', [])
            if not schema_items:
                raise HTTPException(status_code=404, detail="Schema not found in table")
                
            schema_item = schema_items[0]
            s3_key = schema_item.get('s3_key')
            
            if not s3_key:
                raise HTTPException(status_code=404, detail="Schema S3 key not found")
                
            schema_s3_response = s3_client.get_object(Bucket=SCHEMA_BUCKET, Key=s3_key)
            target_schema = json.loads(schema_s3_response['Body'].read().decode('utf-8'))
        except Exception as e:
            print(f"[ERROR] Target schema loading failed: {str(e)}")
            update_job_status(job_id, 'FAILED', error=f"Target schema not found: {str(e)}")
            return
            
        print(f"[DEBUG] Loaded target schema with {len(target_schema.get('tables', []))} tables")
        print(f"[DEBUG] Loaded source schema with {len(source_schema.get('tables', []))} tables")
        print(f"[DEBUG] Initiating GenAI-powered mapping analysis...")
        
        # Generate intelligent mappings between source and target schemas using GenAI
        mappings = generate_schema_mappings(source_schema, target_schema)
        
        # Save mappings to S3
        mapping_config = {
            'migration_id': migration_id,
            'name': f'Generated Mappings for {migration_id}',
            'description': 'Auto-generated intelligent mappings',
            'source_schema': f'schema_{migration_id}.yaml',
            'target_schema': 'target_schema',
            'created_at': datetime.now(timezone.utc).isoformat(),
            'table_mappings': mappings,
            'global_python_code': '',
            'natural_language_context': ''
        }
        
        yaml_content = yaml.dump(mapping_config, default_flow_style=False, sort_keys=False)
        s3_key = f"{migration_id}/mapping/mappings.yaml"
        
        s3_client.put_object(
            Bucket=ETL_BUCKET,
            Key=s3_key,
            Body=yaml_content,
            ContentType='application/x-yaml'
        )
        
        print(f"[DEBUG] Generated {sum(len(table['field_mappings']) for table in mappings.values())} field mappings")
        print(f"[DEBUG] Calling update_job_status with COMPLETED")
        update_job_status(job_id, 'COMPLETED')
        print(f"[DEBUG] update_job_status COMPLETED call finished")
        
    except Exception as e:
        print(f"[ERROR] Failed to generate mappings: {str(e)}")
        import traceback
        print(f"[ERROR] Full traceback: {traceback.format_exc()}")
        update_job_status(job_id, 'FAILED', error=str(e))

def update_job_status(job_id: str, status: str, error: str = None):
    """Update job status in DynamoDB"""
    print(f"[DEBUG] Updating job status: job_id={job_id}, status={status}, error={error}")
    try:
        jobs_table = dynamodb.Table(MAPPING_JOBS_TABLE)
        update_data = {
            'status': status,
            'updated_at': datetime.now(timezone.utc).isoformat()
        }
        
        if status == 'COMPLETED':
            update_data['completed_at'] = datetime.now(timezone.utc).isoformat()
        elif status == 'FAILED' and error:
            update_data['error'] = error
            
        print(f"[DEBUG] Update data: {update_data}")
        # Handle reserved keywords
        expression_attribute_names = {}
        expression_parts = []
        
        for k in update_data.keys():
            if k == 'status':
                expression_attribute_names['#status'] = 'status'
                expression_parts.append('#status = :status')
            else:
                expression_parts.append(f'{k} = :{k}')
        
        update_params = {
            'Key': {'job_id': job_id},
            'UpdateExpression': 'SET ' + ', '.join(expression_parts),
            'ExpressionAttributeValues': {f':{k}': v for k, v in update_data.items()}
        }
        
        if expression_attribute_names:
            update_params['ExpressionAttributeNames'] = expression_attribute_names
            
        jobs_table.update_item(**update_params)
        print(f"[DEBUG] Job status updated successfully")
    except Exception as e:
        print(f"[ERROR] Failed to update job status: {str(e)}")
        import traceback
        print(f"[ERROR] Update status traceback: {traceback.format_exc()}")

def generate_schema_mappings(source_schema: Dict[str, Any], target_schema: Dict[str, Any]) -> Dict[str, Any]:
    """Generate intelligent mappings between source and target schemas using GenAI"""
    all_mappings = {}
    bedrock_client = None
    
    # Initialize Bedrock client if GenAI is enabled
    if ENABLE_GENAI:
        try:
            bedrock_client = BedrockMappingClient()
            print(f"[DEBUG] GenAI mapping enabled - using Claude for intelligent suggestions")
        except Exception as e:
            print(f"[WARNING] Failed to initialize Bedrock client: {str(e)}. Falling back to rule-based mapping.")
            bedrock_client = None
    else:
        print(f"[DEBUG] GenAI mapping disabled - using rule-based mapping only")
    
    # Get all source columns with full context
    source_columns = []
    for table in source_schema.get('tables', []):
        table_id = table.get('table_id', table.get('id', ''))
        table_name = table.get('table_name', table.get('name', ''))
        
        for col in table.get('columns', []):
            source_columns.append({
                'column_name': str(col.get('name', '')).strip(),
                'column_id': col.get('column_id', ''),
                'data_type': col.get('data_type', col.get('type', 'string')),
                'table_id': table_id,
                'table_name': table_name,
                'sample_values': col.get('sample_values', [])
            })
    
    # Generate mappings for each target table
    for target_table in target_schema.get('tables', []):
        table_name = target_table.get('name', '')
        target_columns = target_table.get('columns', [])
        
        field_mappings = []
        

            
        # Process columns in batches for GenAI efficiency
        if bedrock_client and target_columns:
            batch_size = 20  # Reduced batch size for faster processing
            for i in range(0, len(target_columns), batch_size):
                # Process batch without timeout check (Lambda handles timeout)
                    
                batch_columns = target_columns[i:i + batch_size]
                
                # Prepare batch for GenAI
                target_fields = [{'name': str(col.get('name', '')).strip(), 'type': col.get('type', 'string')} for col in batch_columns]
                
                try:
                    ai_suggestions = bedrock_client.generate_batch_mapping_suggestions(target_fields, source_columns)
                    print(f"[DEBUG] GenAI batch suggestions for {len(target_fields)} fields")
                    
                    # Process each suggestion in the batch
                    for target_col in batch_columns:
                        target_field = str(target_col.get('name', '')).strip()
                        target_type = target_col.get('type', 'string')
                        
                        # Find corresponding AI suggestion
                        ai_suggestion = next(
                            (s for s in ai_suggestions if s.get('target_field') == target_field),
                            None
                        )
                        
                        best_match = None
                        if ai_suggestion and ai_suggestion.get('source_field'):
                            best_match = next(
                                (col for col in source_columns if col['column_name'] == ai_suggestion['source_field']),
                                None
                            )
                        
                        # Fallback to rule-based if no AI match
                        if not best_match:
                            best_match = find_best_column_match(target_field, target_type, source_columns)
                            if not ai_suggestion:
                                ai_suggestion = {
                                    'source_field': best_match['column_name'] if best_match else '',
                                    'confidence': calculate_confidence(target_field, best_match) if best_match else 0,
                                    'mapping_type': determine_mapping_type(target_field, target_type, best_match),
                                    'transformation_rule': get_transformation_rule(target_field, target_type, best_match),
                                    'reasoning': 'Rule-based matching'
                                }
                        
                        mapping_type = ai_suggestion.get('mapping_type', 'direct')
                        mapping = {
                            'target_field': target_field,
                            'target_type': target_type,
                            'source_field': ai_suggestion.get('source_field', '') if mapping_type != 'ignore' else '',
                            'source_column_id': best_match.get('column_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'source_table_id': best_match.get('table_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'source_table_name': best_match.get('table_name', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'source_field_type': best_match.get('data_type', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'mapping_type': mapping_type,
                            'transformation_rule': ai_suggestion.get('transformation_rule', '') if mapping_type != 'ignore' else '',
                            'confidence': ai_suggestion.get('confidence', 0),
                            'ai_reasoning': ai_suggestion.get('reasoning', ''),
                            'validated': False
                        }
                        
                        field_mappings.append(mapping)
                        
                except Exception as e:
                    print(f"[WARNING] GenAI batch processing failed: {str(e)}")
                    # Fallback to rule-based for this batch
                    for target_col in batch_columns:
                        target_field = str(target_col.get('name', '')).strip()
                        target_type = target_col.get('type', 'string')
                        best_match = find_best_column_match(target_field, target_type, source_columns)
                        
                        mapping_type = determine_mapping_type(target_field, target_type, best_match)
                        mapping = {
                            'target_field': target_field,
                            'target_type': target_type,
                            'source_field': best_match['column_name'] if best_match and mapping_type != 'ignore' else '',
                            'source_column_id': best_match.get('column_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'source_table_id': best_match.get('table_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'source_table_name': best_match.get('table_name', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'source_field_type': best_match.get('data_type', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                            'mapping_type': mapping_type,
                            'transformation_rule': get_transformation_rule(target_field, target_type, best_match) if mapping_type != 'ignore' else '',
                            'confidence': calculate_confidence(target_field, best_match) if best_match else 0,
                            'ai_reasoning': 'Rule-based fallback',
                            'validated': False
                        }
                        
                        field_mappings.append(mapping)
                        
        # Process any remaining columns with rule-based logic if GenAI timed out
        processed_fields = {mapping['target_field'] for mapping in field_mappings}
        remaining_columns = [col for col in target_columns if str(col.get('name', '')).strip() not in processed_fields]
        
        if remaining_columns:
            print(f"[DEBUG] Processing {len(remaining_columns)} remaining columns with rule-based logic")
            for target_col in remaining_columns:
                target_field = str(target_col.get('name', '')).strip()
                target_type = target_col.get('type', 'string')
                best_match = find_best_column_match(target_field, target_type, source_columns)
                
                mapping_type = determine_mapping_type(target_field, target_type, best_match)
                mapping = {
                    'target_field': target_field,
                    'target_type': target_type,
                    'source_field': best_match['column_name'] if best_match and mapping_type != 'ignore' else '',
                    'source_column_id': best_match.get('column_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'source_table_id': best_match.get('table_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'source_table_name': best_match.get('table_name', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'source_field_type': best_match.get('data_type', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'mapping_type': mapping_type,
                    'transformation_rule': get_transformation_rule(target_field, target_type, best_match) if mapping_type != 'ignore' else '',
                    'confidence': calculate_confidence(target_field, best_match) if best_match else 0,
                    'ai_reasoning': 'Rule-based fallback due to timeout',
                    'validated': False
                }
                
                field_mappings.append(mapping)
        
        # Rule-based processing when GenAI is disabled or not available
        if not bedrock_client and not field_mappings:
            for target_col in target_columns:
                target_field = str(target_col.get('name', '')).strip()
                target_type = target_col.get('type', 'string')
                best_match = find_best_column_match(target_field, target_type, source_columns)
                
                mapping_type = determine_mapping_type(target_field, target_type, best_match)
                mapping = {
                    'target_field': target_field,
                    'target_type': target_type,
                    'source_field': best_match['column_name'] if best_match and mapping_type != 'ignore' else '',
                    'source_column_id': best_match.get('column_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'source_table_id': best_match.get('table_id', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'source_table_name': best_match.get('table_name', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'source_field_type': best_match.get('data_type', '') if best_match and mapping_type not in ['ignore', 'constant'] else '',
                    'mapping_type': mapping_type,
                    'transformation_rule': get_transformation_rule(target_field, target_type, best_match) if mapping_type != 'ignore' else '',
                    'confidence': calculate_confidence(target_field, best_match) if best_match else 0,
                    'ai_reasoning': 'Rule-based matching',
                    'validated': False
                }
                
                field_mappings.append(mapping)

        
        all_mappings[table_name] = {
            'source_table': '',
            'target_table': table_name,
            'operation': 'TRANSFORM',
            'field_mappings': field_mappings
        }
    
    return all_mappings

def find_best_column_match(target_field: str, target_type: str, source_columns: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Find the best matching source column for a target field"""
    target_lower = target_field.lower()
    
    # Exact name match
    for col in source_columns:
        if col.get('column_name', '').lower() == target_lower:
            return col
    
    # Partial name match
    for col in source_columns:
        col_name = col.get('column_name', '').lower()
        if target_lower in col_name or col_name in target_lower:
            return col
    
    return None

def determine_mapping_type(target_field: str, target_type: str, source_match: Optional[Dict[str, Any]]) -> str:
    """Determine the appropriate mapping type"""
    if not source_match:
        return 'ignore'
    
    source_type = source_match.get('data_type', 'string')
    target_lower = target_field.lower()
    
    # Check if transformation is needed
    if 'phone' in target_lower or 'date' in target_lower or source_type != target_type:
        return 'transformation'
    
    return 'direct'

def get_transformation_rule(target_field: str, target_type: str, source_match: Optional[Dict[str, Any]]) -> str:
    """Get appropriate transformation rule"""
    if not source_match:
        return ''
    
    target_lower = target_field.lower()
    source_type = source_match.get('data_type', 'string')
    
    # Field name based transformations
    if 'phone' in target_lower:
        return 'FORMAT_PHONE'
    elif 'date' in target_lower or 'created' in target_lower or 'updated' in target_lower:
        return 'FORMAT_DATE'
    elif 'email' in target_lower:
        return 'LOWER'
    elif 'name' in target_lower:
        return 'TRIM'
    
    # Type conversion transformations
    if source_type != target_type:
        if target_type == 'integer':
            return 'CAST_INT'
        elif target_type == 'float':
            return 'CAST_FLOAT'
        elif target_type == 'string':
            return 'CAST_STRING'
    
    return ''

def calculate_confidence(target_field: str, source_match: Dict[str, Any]) -> int:
    """Calculate confidence score for the mapping"""
    target_lower = target_field.lower()
    source_name = source_match.get('column_name', '').lower()
    
    # Exact match
    if target_lower == source_name:
        return 95
    
    # Partial match
    if target_lower in source_name or source_name in target_lower:
        return 80
    
    return 50

@router.post("/optimize-prompt")
async def optimize_prompt(request_data: PromptOptimizationRequest, request: Request):
    """Optimize a natural language prompt using GenAI"""
    current_user: User = request.state.current_user
    
    if not ENABLE_GENAI:
        raise HTTPException(status_code=400, detail="GenAI features are disabled")
    
    try:
        bedrock_client = BedrockMappingClient()
        optimized_prompt = bedrock_client.optimize_prompt(request_data.prompt)
        
        return {"optimized_prompt": optimized_prompt}
        
    except Exception as e:
        print(f"[ERROR] Failed to optimize prompt: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to optimize prompt: {str(e)}")

