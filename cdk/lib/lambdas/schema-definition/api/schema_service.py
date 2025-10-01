import json
import logging
import os
from typing import List, Optional, Dict, Any
from datetime import datetime
import uuid
import yaml
import boto3
from botocore.exceptions import ClientError

from .schema.models import (
    Schema, Table, Column, ColumnType, RelationshipType, Relationship,
    ColumnConstraints, UserSchemaMetadata,
    ValidationError, ValidationWarning, ValidationSuggestion
)

logger = logging.getLogger(__name__)

class SchemaService:
    """Service for managing schema definitions in AWS Lambda"""
    
    def __init__(self, dynamodb_table: str, s3_bucket: str):
        """Initialize the schema service with AWS resources"""
        # Get AWS configuration
        aws_config = self._get_aws_config()
        
        self.dynamodb = boto3.resource('dynamodb', **aws_config)
        self.table = self.dynamodb.Table(dynamodb_table)
        self.s3_client = boto3.client('s3', **aws_config)
        self.s3_bucket = s3_bucket
    
    def _get_aws_config(self):
        """Get AWS configuration for boto3 clients"""
        config = {
            'region_name': os.getenv('AWS_REGION', 'us-east-1')
        }
        
        # For LocalStack or custom endpoints
        endpoint_url = os.getenv('AWS_ENDPOINT_URL')
        if endpoint_url:
            config['endpoint_url'] = endpoint_url
        
        return config
    
    def _get_s3_key(self, user_id: str, schema_id: str) -> str:
        """Generate S3 key for schema storage"""
        return f"schemas/{user_id}/{schema_id}/schema.json"
    
    def _save_schema_to_s3(self, user_id: str, schema: Schema) -> str:
        """Save schema to S3 and return the S3 key"""
        s3_key = self._get_s3_key(user_id, schema.schema_id)
        
        try:
            # Convert schema to JSON
            schema_json = schema.model_dump_json(indent=2)
            
            # Upload to S3
            self.s3_client.put_object(
                Bucket=self.s3_bucket,
                Key=s3_key,
                Body=schema_json,
                ContentType='application/json',
                ServerSideEncryption='AES256'
            )
            
            return s3_key
        except ClientError as e:
            logger.error(f"Failed to save schema to S3: {str(e)}")
            raise
    
    def _load_schema_from_s3(self, s3_key: str) -> Optional[Schema]:
        """Load schema from S3"""
        try:
            response = self.s3_client.get_object(
                Bucket=self.s3_bucket,
                Key=s3_key
            )
            
            schema_data = json.loads(response['Body'].read().decode('utf-8'))
            return Schema(**schema_data)
            
        except ClientError as e:
            if e.response['Error']['Code'] == 'NoSuchKey':
                return None
            logger.error(f"Failed to load schema from S3: {str(e)}")
            raise
    
    def _save_metadata_to_dynamodb(self, metadata: UserSchemaMetadata):
        """Save schema metadata to DynamoDB"""
        try:
            self.table.put_item(Item=metadata.to_dynamodb_item())
        except ClientError as e:
            logger.error(f"Failed to save metadata to DynamoDB: {str(e)}")
            raise
    
    def _delete_schema_from_s3(self, s3_key: str):
        """Delete schema from S3"""
        try:
            self.s3_client.delete_object(
                Bucket=self.s3_bucket,
                Key=s3_key
            )
        except ClientError as e:
            logger.error(f"Failed to delete schema from S3: {str(e)}")
            raise
    
    def create_schema(self, user_id: str, name: str, description: Optional[str] = None) -> Schema:
        """Create a new schema"""
        try:
            # Create schema object
            schema = Schema(
                name=name,
                description=description
            )
            
            # Save to S3
            s3_key = self._save_schema_to_s3(user_id, schema)
            
            # Save metadata to DynamoDB
            metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(metadata)
            
            logger.info(f"Created schema {schema.schema_id} for user {user_id}")
            return schema
            
        except Exception as e:
            logger.error(f"Failed to create schema: {str(e)}")
            raise
    
    def list_user_schemas(self, user_id: str) -> List[Schema]:
        """List all schemas for a user"""
        try:
            response = self.table.query(
                KeyConditionExpression='user_id = :user_id',
                ExpressionAttributeValues={':user_id': user_id}
            )
            
            schemas = []
            for item in response['Items']:
                metadata = UserSchemaMetadata.from_dynamodb_item(item)
                schema = self._load_schema_from_s3(metadata.s3_key)
                if schema:
                    schemas.append(schema)
            
            return schemas
            
        except ClientError as e:
            logger.error(f"Failed to list schemas for user {user_id}: {str(e)}")
            raise
    
    def list_all_schemas(self) -> List[Schema]:
        """List all schemas across all users"""
        try:
            response = self.table.scan()
            
            schemas = []
            for item in response['Items']:
                metadata = UserSchemaMetadata.from_dynamodb_item(item)
                schema = self._load_schema_from_s3(metadata.s3_key)
                if schema:
                    schemas.append(schema)
            
            return schemas
            
        except ClientError as e:
            logger.error(f"Failed to list all schemas: {str(e)}")
            raise
    
    def get_schema_by_id(self, schema_id: str) -> Optional[Schema]:
        """Get a schema by ID without requiring user_id"""
        try:
            # Scan for the schema_id since we don't have user_id
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return None
            
            # Should only be one item with this schema_id
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            return self._load_schema_from_s3(metadata.s3_key)
            
        except ClientError as e:
            logger.error(f"Failed to get schema {schema_id}: {str(e)}")
            raise
    
    def get_user_schema(self, user_id: str, schema_id: str) -> Optional[Schema]:
        """Get a specific schema for a user"""
        try:
            response = self.table.get_item(
                Key={
                    'user_id': user_id,
                    'schema_id': schema_id
                }
            )
            
            if 'Item' not in response:
                return None
            
            metadata = UserSchemaMetadata.from_dynamodb_item(response['Item'])
            return self._load_schema_from_s3(metadata.s3_key)
            
        except ClientError as e:
            logger.error(f"Failed to get schema {schema_id} for user {user_id}: {str(e)}")
            raise
    
    def update_schema(self, user_id: str, schema_id: str, name: Optional[str] = None, 
                     description: Optional[str] = None) -> Optional[Schema]:
        """Update a schema"""
        try:
            # Get existing schema
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            # Update fields
            if name is not None:
                schema.name = name
            if description is not None:
                schema.description = description
            
            schema.update_timestamp()
            
            # Save updated schema to S3
            s3_key = self._save_schema_to_s3(user_id, schema)
            
            # Update metadata in DynamoDB
            metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(metadata)
            
            logger.info(f"Updated schema {schema_id} for user {user_id}")
            return schema
            
        except Exception as e:
            logger.error(f"Failed to update schema {schema_id}: {str(e)}")
            raise
    
    def update_schema_by_id(self, schema_id: str, name: Optional[str] = None, 
                           description: Optional[str] = None) -> Optional[Schema]:
        """Update a schema by ID without requiring user_id"""
        try:
            # First find the schema and its owner
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return None
            
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            user_id = metadata.user_id
            
            # Get the schema
            schema = self._load_schema_from_s3(metadata.s3_key)
            if not schema:
                return None
            
            # Update fields
            if name is not None:
                schema.name = name
            if description is not None:
                schema.description = description
            
            schema.update_timestamp()
            
            # Save updated schema to S3
            s3_key = self._save_schema_to_s3(user_id, schema)
            
            # Update metadata in DynamoDB
            updated_metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(updated_metadata)
            
            logger.info(f"Updated schema {schema_id}")
            return schema
            
        except Exception as e:
            logger.error(f"Failed to update schema {schema_id}: {str(e)}")
            raise

    def update_complete_schema(self, user_id: str, schema_id: str, 
                              name: Optional[str] = None, description: Optional[str] = None,
                              tables: Optional[List[dict]] = None, 
                              processing_order: Optional[List[str]] = None,
                              processing_order_set: Optional[bool] = None) -> Optional[Schema]:
        """Update a complete schema with all its components"""
        try:
            # Get existing schema
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            # Update basic fields
            if name is not None:
                schema.name = name
            if description is not None:
                schema.description = description
            
            # Update tables if provided
            if tables is not None:
                # Convert table dictionaries back to Table objects
                schema.tables = []
                for table_data in tables:
                    table = self._dict_to_table(table_data)
                    schema.tables.append(table)
            
            # Update processing order if provided
            if processing_order is not None:
                schema.processing_order = processing_order
            
            schema.update_timestamp()
            
            # Save updated schema to S3
            s3_key = self._save_schema_to_s3(user_id, schema)
            
            # Update metadata in DynamoDB
            metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(metadata)
            
            logger.info(f"Updated complete schema {schema_id} for user {user_id} with {len(schema.tables)} tables")
            return schema
            
        except Exception as e:
            logger.error(f"Failed to update complete schema {schema_id}: {str(e)}")
            raise
    
    def update_complete_schema_by_id(self, schema_id: str, 
                                    name: Optional[str] = None, description: Optional[str] = None,
                                    tables: Optional[List[dict]] = None, 
                                    processing_order: Optional[List[str]] = None,
                                    processing_order_set: Optional[bool] = None) -> Optional[Schema]:
        """Update a complete schema by ID without requiring user_id"""
        try:
            # First find the schema and its owner
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return None
            
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            user_id = metadata.user_id
            
            # Get the schema
            schema = self._load_schema_from_s3(metadata.s3_key)
            if not schema:
                return None
            
            # Update basic fields
            if name is not None:
                schema.name = name
            if description is not None:
                schema.description = description
            
            # Update tables if provided
            if tables is not None:
                # Convert table dictionaries back to Table objects
                schema.tables = []
                for table_data in tables:
                    table = self._dict_to_table(table_data)
                    schema.tables.append(table)
            
            # Update processing order if provided
            if processing_order is not None:
                schema.processing_order = processing_order
            
            schema.update_timestamp()
            
            # Save updated schema to S3
            s3_key = self._save_schema_to_s3(user_id, schema)
            
            # Update metadata in DynamoDB
            updated_metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(updated_metadata)
            
            logger.info(f"Updated complete schema {schema_id} with {len(schema.tables)} tables")
            return schema
            
        except Exception as e:
            logger.error(f"Failed to update complete schema {schema_id}: {str(e)}")
            raise

    def _dict_to_table(self, table_data: dict) -> Table:
        """Convert dictionary to Table object"""
        try:
            logger.info(f"📋 Processing table: {table_data.get('name', 'Unknown')}")
            logger.info(f"📋 Found {len(table_data.get('columns', []))} columns and {len(table_data.get('relationships', []))} relationships")
            
            # Convert columns
            columns = []
            for col_data in table_data.get('columns', []):
                logger.info(f"🔹 Converting column: {col_data.get('name', 'Unknown')} ({col_data.get('type', 'unknown')})")
                constraints = ColumnConstraints(**col_data.get('constraints', {}))
                column = Column(
                    column_id=col_data.get('column_id', str(uuid.uuid4())),
                    name=col_data['name'],
                    type=ColumnType(col_data['type']),
                    description=col_data.get('description'),
                    nullable=col_data.get('nullable', True),
                    mandatory=col_data.get('mandatory', False),
                    default_value=col_data.get('default_value'),
                    constraints=constraints
                )
                columns.append(column)
                logger.info(f"✅ Column '{column.name}' converted successfully")
            
            # Convert relationships
            relationships = []
            for rel_data in table_data.get('relationships', []):
                rel_type = rel_data.get('type', 'unknown')
                logger.info(f"🔗 Converting relationship: {rel_type} from {rel_data.get('from_column_id', 'unknown')} to {rel_data.get('to_table_id', 'unknown')}")
                relationship = Relationship(
                    relationship_id=rel_data.get('relationship_id', str(uuid.uuid4())),
                    name=rel_data.get('name'),
                    type=RelationshipType(rel_data['type']),
                    from_column_id=rel_data['from_column_id'],
                    to_table_id=rel_data['to_table_id'],
                    to_column_id=rel_data['to_column_id']
                )
                relationships.append(relationship)
                logger.info(f"✅ Relationship '{relationship.relationship_id}' converted successfully")
            
            # Create table
            table = Table(
                table_id=table_data.get('table_id', str(uuid.uuid4())),
                name=table_data['name'],
                description=table_data.get('description'),
                columns=columns,
                relationships=relationships
            )
            
            logger.info(f"🎉 Table '{table.name}' created successfully: {len(table.columns)} columns, {len(table.relationships)} relationships")
            return table
            
        except Exception as e:
            logger.error(f"Failed to convert dict to table: {str(e)}")
            logger.error(f"Table data that failed: {table_data}")
            raise
    
    def delete_schema(self, user_id: str, schema_id: str) -> bool:
        """Delete a schema"""
        try:
            # Get existing schema metadata
            response = self.table.get_item(
                Key={
                    'user_id': user_id,
                    'schema_id': schema_id
                }
            )
            
            if 'Item' not in response:
                return False
            
            metadata = UserSchemaMetadata.from_dynamodb_item(response['Item'])
            
            # Delete from S3
            self._delete_schema_from_s3(metadata.s3_key)
            
            # Delete from DynamoDB
            self.table.delete_item(
                Key={
                    'user_id': user_id,
                    'schema_id': schema_id
                }
            )
            
            logger.info(f"Deleted schema {schema_id} for user {user_id}")
            return True
            
        except ClientError as e:
            logger.error(f"Failed to delete schema {schema_id}: {str(e)}")
            raise
    
    def delete_schema_by_id(self, schema_id: str) -> bool:
        """Delete a schema by ID without requiring user_id"""
        try:
            # First find the schema and its owner
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return False
            
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            user_id = metadata.user_id
            
            # Delete from S3
            self._delete_schema_from_s3(metadata.s3_key)
            
            # Delete from DynamoDB
            self.table.delete_item(
                Key={
                    'user_id': user_id,
                    'schema_id': schema_id
                }
            )
            
            logger.info(f"Deleted schema {schema_id}")
            return True
            
        except ClientError as e:
            logger.error(f"Failed to delete schema {schema_id}: {str(e)}")
            raise
    
    def add_table(self, user_id: str, schema_id: str, name: str, 
                  description: Optional[str] = None) -> Optional[Schema]:
        """Add a table to a schema"""
        try:
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            # Check if table name already exists
            if any(table.name == name for table in schema.tables):
                raise ValueError(f"Table '{name}' already exists in schema")
            
            table = Table(
                name=name,
                description=description
            )
            
            schema.tables.append(table)
            schema.update_timestamp()
            
            # Save updated schema
            s3_key = self._save_schema_to_s3(user_id, schema)
            metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(metadata)
            
            return schema
            
        except Exception as e:
            logger.error(f"Failed to add table to schema {schema_id}: {str(e)}")
            raise
    
    def add_table_by_schema_id(self, schema_id: str, name: str, 
                              description: Optional[str] = None) -> Optional[Schema]:
        """Add a table to a schema by schema ID without requiring user_id"""
        try:
            # First find the schema and its owner
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return None
            
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            user_id = metadata.user_id
            
            # Get the schema
            schema = self._load_schema_from_s3(metadata.s3_key)
            if not schema:
                return None
            
            # Check if table name already exists
            if any(table.name == name for table in schema.tables):
                raise ValueError(f"Table '{name}' already exists in schema")
            
            table = Table(
                name=name,
                description=description
            )
            
            schema.tables.append(table)
            schema.update_timestamp()
            
            # Save updated schema
            s3_key = self._save_schema_to_s3(user_id, schema)
            updated_metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(updated_metadata)
            
            return schema
            
        except Exception as e:
            logger.error(f"Failed to add table to schema {schema_id}: {str(e)}")
            raise
    
    def add_column(self, user_id: str, schema_id: str, table_id: str, name: str,
                   column_type: ColumnType, description: Optional[str] = None,
                   nullable: bool = True, mandatory: bool = False,
                   primary_key: bool = False, foreign_key: bool = False,
                   unique: bool = False, default_value: Any = None) -> Optional[Schema]:
        """Add a column to a table"""
        try:
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            table = schema.get_table_by_id(table_id)
            if not table:
                raise ValueError(f"Table not found: {table_id}")
            
            # Check if column name already exists in table
            if any(column.name == name for column in table.columns):
                raise ValueError(f"Column '{name}' already exists in table '{table.name}'")
            
            # Create constraints
            constraints = ColumnConstraints(
                primary_key=primary_key,
                foreign_key=foreign_key,
                unique=unique,
                not_null=not nullable
            )
            
            column = Column(
                name=name,
                type=column_type,
                description=description,
                nullable=nullable,
                mandatory=mandatory,
                default_value=default_value,
                constraints=constraints
            )
            
            table.columns.append(column)
            schema.update_timestamp()
            
            # Save updated schema
            s3_key = self._save_schema_to_s3(user_id, schema)
            metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(metadata)
            
            return schema
            
        except Exception as e:
            logger.error(f"Failed to add column to table {table_id}: {str(e)}")
            raise
    
    def set_processing_order(self, user_id: str, schema_id: str, 
                            table_ids: List[str]) -> Optional[Schema]:
        """Set the processing order for tables in a schema"""
        try:
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            # Validate all table IDs exist
            existing_table_ids = {table.table_id for table in schema.tables}
            provided_table_ids = set(table_ids)
            
            if existing_table_ids != provided_table_ids:
                missing = existing_table_ids - provided_table_ids
                extra = provided_table_ids - existing_table_ids
                
                error_msg = []
                if missing:
                    error_msg.append(f"Missing table IDs: {', '.join(missing)}")
                if extra:
                    error_msg.append(f"Unknown table IDs: {', '.join(extra)}")
                
                raise ValueError("; ".join(error_msg))
            
            schema.processing_order = table_ids
            schema.update_timestamp()
            
            # Save updated schema
            s3_key = self._save_schema_to_s3(user_id, schema)
            metadata = UserSchemaMetadata.from_schema(user_id, schema, s3_key)
            self._save_metadata_to_dynamodb(metadata)
            
            return schema
            
        except Exception as e:
            logger.error(f"Failed to set processing order for schema {schema_id}: {str(e)}")
            raise
    
    def validate_schema(self, user_id: str, schema_id: str) -> Optional[Dict[str, Any]]:
        """Validate a schema and return validation results"""
        try:
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            errors = []
            warnings = []
            suggestions = []
            
            # Check if schema has tables
            if not schema.tables:
                warnings.append(ValidationWarning(
                    type="schema_structure",
                    message="Schema has no tables defined"
                ))
            else:
                # Suggest adding descriptions for tables without them
                tables_without_desc = [t for t in schema.tables if not t.description]
                if tables_without_desc:
                    suggestions.append(ValidationSuggestion(
                        type="documentation",
                        message=f"Consider adding descriptions to {len(tables_without_desc)} tables for better documentation"
                    ))
            
            # Validate each table
            for table in schema.tables:
                table_errors, table_warnings, table_suggestions = self._validate_table(table, schema)
                errors.extend(table_errors)
                warnings.extend(table_warnings)
                suggestions.extend(table_suggestions)
            
            # Validate processing order
            if schema.processing_order:
                if not schema.validate_processing_order():
                    errors.append(ValidationError(
                        type="processing_order",
                        message="Processing order does not include all tables"
                    ))
            else:
                warnings.append(ValidationWarning(
                    type="processing_order",
                    message="Processing order not set - tables will be processed in arbitrary order"
                ))
            
            # Validate relationships
            relationship_errors = self._validate_relationships(schema)
            errors.extend(relationship_errors)
            
            return {
                "is_valid": len(errors) == 0,
                "errors": [e.model_dump() for e in errors],
                "warnings": [w.model_dump() for w in warnings],
                "suggestions": [s.model_dump() for s in suggestions]
            }
            
        except Exception as e:
            logger.error(f"Failed to validate schema {schema_id}: {str(e)}")
            raise
    
    def validate_schema_by_id(self, schema_id: str) -> Optional[Dict[str, Any]]:
        """Validate a schema by ID without requiring user_id"""
        try:
            schema = self.get_schema_by_id(schema_id)
            if not schema:
                return None
            
            errors = []
            warnings = []
            suggestions = []
            
            # Check if schema has tables
            if not schema.tables:
                warnings.append(ValidationWarning(
                    type="schema_structure",
                    message="Schema has no tables defined"
                ))
            else:
                # Suggest adding descriptions for tables without them
                tables_without_desc = [t for t in schema.tables if not t.description]
                if tables_without_desc:
                    suggestions.append(ValidationSuggestion(
                        type="documentation",
                        message=f"Consider adding descriptions to {len(tables_without_desc)} tables for better documentation"
                    ))
            
            # Validate each table
            for table in schema.tables:
                table_errors, table_warnings, table_suggestions = self._validate_table(table, schema)
                errors.extend(table_errors)
                warnings.extend(table_warnings)
                suggestions.extend(table_suggestions)
            
            # Validate processing order
            if schema.processing_order:
                if not schema.validate_processing_order():
                    errors.append(ValidationError(
                        type="processing_order",
                        message="Processing order does not include all tables"
                    ))
            else:
                warnings.append(ValidationWarning(
                    type="processing_order",
                    message="Processing order not set - tables will be processed in arbitrary order"
                ))
            
            # Validate relationships
            relationship_errors = self._validate_relationships(schema)
            errors.extend(relationship_errors)
            
            return {
                "is_valid": len(errors) == 0,
                "errors": [e.model_dump() for e in errors],
                "warnings": [w.model_dump() for w in warnings],
                "suggestions": [s.model_dump() for s in suggestions]
            }
            
        except Exception as e:
            logger.error(f"Failed to validate schema {schema_id}: {str(e)}")
            raise
    
    def export_schema_yaml(self, user_id: str, schema_id: str) -> Optional[str]:
        """Export schema as clean, portable YAML and save to S3"""
        try:
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            # Create clean, portable dictionary for export
            export_dict = self._create_clean_export_dict(schema)
            
            # Convert to clean YAML without Python-specific serialization
            yaml_content = yaml.dump(
                export_dict, 
                default_flow_style=False, 
                indent=2,
                sort_keys=False
            )
            
            # Save exported YAML to S3 for archival/backup
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            export_s3_key = f"exports/{user_id}/{schema_id}/schema_full_{timestamp}.yaml"
            latest_s3_key = f"exports/{user_id}/{schema_id}/latest/schema_full.yaml"
            
            try:
                # Save timestamped version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=export_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'full'
                    }
                )
                
                # Save latest version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=latest_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'full'
                    }
                )
                
                logger.info(f"Exported full schema {schema_id} to S3: {export_s3_key}")
            except ClientError as s3_error:
                logger.warning(f"Failed to save export to S3: {str(s3_error)}")
                # Continue anyway - we can still return the YAML for download
            
            return yaml_content
            
        except Exception as e:
            logger.error(f"Failed to export schema {schema_id} as YAML: {str(e)}")
            raise

    def export_schema_yaml_by_id(self, schema_id: str) -> Optional[str]:
        """Export schema as clean, portable YAML by ID without requiring user_id"""
        try:
            # First find the schema and its owner
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return None
            
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            user_id = metadata.user_id
            
            # Get the schema
            schema = self._load_schema_from_s3(metadata.s3_key)
            if not schema:
                return None
            
            # Create clean, portable dictionary for export
            export_dict = self._create_clean_export_dict(schema)
            
            # Convert to clean YAML without Python-specific serialization
            yaml_content = yaml.dump(
                export_dict, 
                default_flow_style=False, 
                indent=2,
                sort_keys=False
            )
            
            # Save exported YAML to S3 for archival/backup
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            export_s3_key = f"exports/{user_id}/{schema_id}/schema_full_{timestamp}.yaml"
            latest_s3_key = f"exports/{user_id}/{schema_id}/latest/schema_full.yaml"
            
            try:
                # Save timestamped version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=export_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'full'
                    }
                )
                
                # Save latest version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=latest_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'full'
                    }
                )
                
                logger.info(f"Exported full schema {schema_id} to S3: {export_s3_key}")
            except ClientError as s3_error:
                logger.warning(f"Failed to save export to S3: {str(s3_error)}")
                # Continue anyway - we can still return the YAML for download
            
            return yaml_content
            
        except Exception as e:
            logger.error(f"Failed to export schema {schema_id} as YAML: {str(e)}")
            raise
    
    def export_schema_yaml_reduced(self, user_id: str, schema_id: str) -> Optional[str]:
        """Export schema as reduced, LLM-friendly YAML and save to S3"""
        try:
            schema = self.get_user_schema(user_id, schema_id)
            if not schema:
                return None
            
            # Create reduced, LLM-friendly dictionary for export
            export_dict = self._create_reduced_export_dict(schema)
            
            # Convert to clean YAML
            yaml_content = yaml.dump(
                export_dict, 
                default_flow_style=False, 
                indent=2,
                sort_keys=False
            )
            
            # Save exported YAML to S3 for archival/backup
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            export_s3_key = f"exports/{user_id}/{schema_id}/schema_reduced_{timestamp}.yaml"
            latest_s3_key = f"exports/{user_id}/{schema_id}/latest/schema_reduced.yaml"
            
            try:
                # Save timestamped version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=export_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'reduced'
                    }
                )
                
                # Save latest version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=latest_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'reduced'
                    }
                )
                
                logger.info(f"Exported reduced schema {schema_id} to S3: {export_s3_key}")
            except ClientError as s3_error:
                logger.warning(f"Failed to save reduced export to S3: {str(s3_error)}")
                # Continue anyway - we can still return the YAML for download
            
            return yaml_content
            
        except Exception as e:
            logger.error(f"Failed to export schema {schema_id} as reduced YAML: {str(e)}")
            raise
    
    def export_schema_yaml_reduced_by_id(self, schema_id: str) -> Optional[str]:
        """Export schema as reduced, LLM-friendly YAML by ID without requiring user_id"""
        try:
            # First find the schema and its owner
            response = self.table.scan(
                FilterExpression='schema_id = :schema_id',
                ExpressionAttributeValues={':schema_id': schema_id}
            )
            
            if not response['Items']:
                return None
            
            item = response['Items'][0]
            metadata = UserSchemaMetadata.from_dynamodb_item(item)
            user_id = metadata.user_id
            
            # Get the schema
            schema = self._load_schema_from_s3(metadata.s3_key)
            if not schema:
                return None
            
            # Create reduced, LLM-friendly dictionary for export
            export_dict = self._create_reduced_export_dict(schema)
            
            # Convert to clean YAML
            yaml_content = yaml.dump(
                export_dict, 
                default_flow_style=False, 
                indent=2,
                sort_keys=False
            )
            
            # Save exported YAML to S3 for archival/backup
            timestamp = datetime.now().strftime('%Y%m%d_%H%M%S')
            export_s3_key = f"exports/{user_id}/{schema_id}/schema_reduced_{timestamp}.yaml"
            latest_s3_key = f"exports/{user_id}/{schema_id}/latest/schema_reduced.yaml"
            
            try:
                # Save timestamped version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=export_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'reduced'
                    }
                )
                
                # Save latest version
                self.s3_client.put_object(
                    Bucket=self.s3_bucket,
                    Key=latest_s3_key,
                    Body=yaml_content,
                    ContentType='application/x-yaml',
                    ServerSideEncryption='AES256',
                    Metadata={
                        'schema_id': schema_id,
                        'schema_name': schema.name,
                        'exported_by': user_id,
                        'export_timestamp': datetime.now().isoformat(),
                        'table_count': str(len(schema.tables)),
                        'export_type': 'reduced'
                    }
                )
                
                logger.info(f"Exported reduced schema {schema_id} to S3: {export_s3_key}")
            except ClientError as s3_error:
                logger.warning(f"Failed to save reduced export to S3: {str(s3_error)}")
                # Continue anyway - we can still return the YAML for download
            
            return yaml_content
            
        except Exception as e:
            logger.error(f"Failed to export schema {schema_id} as reduced YAML: {str(e)}")
            raise

    def _create_clean_export_dict(self, schema: Schema) -> dict:
        """Create a clean, portable dictionary for YAML export"""
        
        def clean_column(column: Column) -> dict:
            """Convert column to clean dictionary"""
            return {
                'column_id': column.column_id,
                'name': column.name,
                'type': column.type.value,  # Convert enum to string
                'description': column.description or '',
                'nullable': column.nullable,
                'mandatory': column.mandatory,
                'default_value': column.default_value,
                'constraints': {
                    'primary_key': column.constraints.primary_key,
                    'foreign_key': column.constraints.foreign_key,
                    'unique': column.constraints.unique,
                    'not_null': column.constraints.not_null,
                    'min_value': column.constraints.min_value,
                    'max_value': column.constraints.max_value,
                    'pattern': column.constraints.pattern,
                    'check_constraint': column.constraints.check_constraint
                }
                # FIXED: Removed foreign_key_reference - this is handled through relationships
            }
        
        def clean_relationship(relationship: Relationship) -> dict:
            """Convert relationship to clean dictionary"""
            return {
                'relationship_id': relationship.relationship_id,
                'name': relationship.name or '',
                'type': relationship.type.value,  # Convert enum to string
                'from_column_id': relationship.from_column_id,
                'to_table_id': relationship.to_table_id,
                'to_column_id': relationship.to_column_id
            }
        
        def clean_table(table: Table) -> dict:
            """Convert table to clean dictionary"""
            return {
                'table_id': table.table_id,
                'name': table.name,
                'description': table.description or '',
                'columns': [clean_column(col) for col in table.columns],
                'relationships': [clean_relationship(rel) for rel in table.relationships],
                'constraints': {
                    'require_primary_key': table.constraints.require_primary_key,
                    'allow_duplicates': table.constraints.allow_duplicates,
                    'unique_constraints': table.constraints.unique_constraints
                }
            }
        
        # Create clean export dictionary
        export_dict = {
            'schema_id': schema.schema_id,
            'name': schema.name,
            'description': schema.description or '',
            'created_at': schema.created_at.isoformat(),
            'updated_at': schema.updated_at.isoformat(),
            'processing_order': schema.processing_order,
            'tables': [clean_table(table) for table in schema.tables]
        }
        
        return export_dict

    def _create_reduced_export_dict(self, schema: Schema) -> dict:
        """Create a reduced, LLM-friendly dictionary for YAML export"""
        
        def get_table_description(table: Table) -> str:
            """Get table description with row count if available"""
            if table.description:
                # Extract row count from description if present
                if "rows" in table.description.lower():
                    return table.description
                else:
                    return table.description
            return ""

        def get_primary_key(table: Table) -> Optional[str]:
            """Get the primary key column name"""
            for column in table.columns:
                if column.constraints.primary_key:
                    return column.name
            return None

        def create_column_dict(column: Column) -> dict:
            """Create simplified column dictionary"""
            col_dict = {
                'type': column.type.value.lower(),
                'required': not column.nullable
            }
            
            # Add unique constraint if present
            if column.constraints.unique:
                col_dict['unique'] = True
                
            # Add auto_generated for auto-increment primary keys
            if column.constraints.primary_key and 'auto' in (column.description or '').lower():
                col_dict['auto_generated'] = True
                
            # Add references for foreign keys
            if column.constraints.foreign_key:
                # Find the relationship that uses this column
                for table in schema.tables:
                    for relationship in table.relationships:
                        if relationship.from_column_id == column.column_id:
                            # Get the referenced table and column names
                            ref_table = schema.get_table_by_id(relationship.to_table_id)
                            ref_column = schema.get_column_by_id(relationship.to_table_id, relationship.to_column_id)
                            if ref_table and ref_column:
                                col_dict['references'] = f"{ref_table.name}.{ref_column.name}"
                            break
                        
            return col_dict

        def create_relationships_list(table: Table) -> List[dict]:
            """Create simplified relationships list"""
            relationships = []
            for relationship in table.relationships:
                # Get the referenced table and column names
                ref_table = schema.get_table_by_id(relationship.to_table_id)
                ref_column = schema.get_column_by_id(relationship.to_table_id, relationship.to_column_id)
                
                if ref_table and ref_column:
                    relationships.append({
                        'to': f"{ref_table.name}.{ref_column.name}",
                        'type': relationship.type.value.lower().replace('_', '-')
                    })
            return relationships

        # Create the reduced schema structure
        reduced_schema = {
            'schema': {
                'name': schema.name,
                'description': schema.description or ''
            },
            'tables': {}
        }

        # Process each table
        for table in schema.tables:
            table_dict = {
                'description': get_table_description(table),
                'columns': {}
            }
            
            # Add primary key if exists
            primary_key = get_primary_key(table)
            if primary_key:
                table_dict['primary_key'] = primary_key
            
            # Add columns with simplified format
            for column in table.columns:
                table_dict['columns'][column.name] = create_column_dict(column)
            
            # Add relationships if any exist
            relationships = create_relationships_list(table)
            if relationships:
                table_dict['relationships'] = relationships
            
            reduced_schema['tables'][table.name] = table_dict

        return reduced_schema
    
    def _validate_table(self, table: Table, schema: Schema) -> tuple[List[ValidationError], List[ValidationWarning], List[ValidationSuggestion]]:
        """Validate a table and return lists of errors, warnings, and suggestions"""
        errors = []
        warnings = []
        suggestions = []
        
        # Check if table has columns
        if not table.columns:
            errors.append(ValidationError(
                type="table_structure",
                message=f"Table '{table.name}' has no columns defined",
                table_id=table.table_id
            ))
            return errors, warnings, suggestions  # Can't validate further without columns
        
        # Check for primary key - FIXED: Composite primary keys are valid
        primary_keys = [col for col in table.columns if col.constraints.primary_key]
        if not primary_keys:
            if table.constraints.require_primary_key:
                errors.append(ValidationError(
                    type="primary_key",
                    message=f"Table '{table.name}' requires a primary key but none is defined",
                    table_id=table.table_id
                ))
            else:
                warnings.append(ValidationWarning(
                    type="primary_key",
                    message=f"Table '{table.name}' has no primary key defined",
                    table_id=table.table_id
                ))
                suggestions.append(ValidationSuggestion(
                    type="primary_key",
                    message=f"Consider adding a primary key to table '{table.name}' for better data integrity",
                    table_id=table.table_id
                ))
        # REMOVED: Multiple primary key columns are valid for composite keys
        # Junction tables commonly use composite primary keys (e.g., user_id + group_id)
        
        # Check for duplicate column names
        column_names = [col.name for col in table.columns]
        if len(column_names) != len(set(column_names)):
            errors.append(ValidationError(
                type="column_names",
                message=f"Table '{table.name}' has duplicate column names",
                table_id=table.table_id
            ))
        
        # Check for columns without descriptions
        columns_without_desc = [col for col in table.columns if not col.description]
        if columns_without_desc:
            suggestions.append(ValidationSuggestion(
                type="documentation",
                message=f"Consider adding descriptions to {len(columns_without_desc)} columns in table '{table.name}'",
                table_id=table.table_id
            ))
        
        # Validate foreign key references - FIXED: Check relationships instead of column.foreign_key_reference
        for column in table.columns:
            if column.constraints.foreign_key:
                # Look for a relationship that uses this column as source
                relationship = None
                for rel in table.relationships:
                    if rel.from_column_id == column.column_id:
                        relationship = rel
                        break
                
                if relationship:
                    # Check if referenced table exists
                    ref_table = schema.get_table_by_id(relationship.to_table_id)
                    if not ref_table:
                        errors.append(ValidationError(
                            type="foreign_key",
                            message=f"Column '{column.name}' in table '{table.name}' references non-existent table",
                            table_id=table.table_id,
                            column_id=column.column_id
                        ))
                    else:
                        # Check if referenced column exists
                        ref_column = schema.get_column_by_id(relationship.to_table_id, relationship.to_column_id)
                        if not ref_column:
                            errors.append(ValidationError(
                                type="foreign_key",
                                message=f"Column '{column.name}' in table '{table.name}' references non-existent column",
                                table_id=table.table_id,
                                column_id=column.column_id
                            ))
                else:
                    # Column marked as FK but no relationship found - this is normal for imported schemas
                    # where relationships might not be fully reconstructed yet
                    pass  # Don't error on this - it's not necessarily a problem
        
        return errors, warnings, suggestions
    
    def _validate_relationships(self, schema: Schema) -> List[ValidationError]:
        """Validate relationships in the schema"""
        errors = []
        
        for table in schema.tables:
            for relationship in table.relationships:
                # Check if target table exists
                target_table = schema.get_table_by_id(relationship.to_table_id)
                if not target_table:
                    errors.append(ValidationError(
                        type="relationship",
                        message=f"Relationship in table '{table.name}' references non-existent table",
                        table_id=table.table_id,
                        relationship_id=relationship.relationship_id
                    ))
                    continue
                
                # Check if target column exists
                target_column = schema.get_column_by_id(relationship.to_table_id, relationship.to_column_id)
                if not target_column:
                    errors.append(ValidationError(
                        type="relationship",
                        message=f"Relationship in table '{table.name}' references non-existent target column",
                        table_id=table.table_id,
                        relationship_id=relationship.relationship_id
                    ))
                
                # Check if source column exists
                source_column = schema.get_column_by_id(table.table_id, relationship.from_column_id)
                if not source_column:
                    errors.append(ValidationError(
                        type="relationship",
                        message=f"Relationship in table '{table.name}' references non-existent source column",
                        table_id=table.table_id,
                        relationship_id=relationship.relationship_id
                    ))
        
        return errors
