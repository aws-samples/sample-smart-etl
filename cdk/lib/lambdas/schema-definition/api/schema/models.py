from pydantic import BaseModel, Field
from typing import List, Optional, Any, Union
from datetime import datetime
from enum import Enum
import uuid

class ColumnType(str, Enum):
    """Supported column data types"""
    STRING = "string"
    INTEGER = "integer"
    FLOAT = "float"
    BOOLEAN = "boolean"
    DATE = "date"
    DATETIME = "datetime"
    TEXT = "text"

class RelationshipType(str, Enum):
    """Supported relationship types"""
    ONE_TO_ONE = "one-to-one"
    ONE_TO_MANY = "one-to-many"
    MANY_TO_ONE = "many-to-one"
    MANY_TO_MANY = "many-to-many"

class ColumnConstraints(BaseModel):
    """Column constraints"""
    primary_key: bool = False
    foreign_key: bool = False
    unique: bool = False
    not_null: bool = False
    min_value: Optional[Union[int, float]] = None
    max_value: Optional[Union[int, float]] = None
    pattern: Optional[str] = None
    check_constraint: Optional[str] = None

class ForeignKeyReference(BaseModel):
    """Foreign key reference information"""
    referenced_table_id: str
    referenced_column_id: str

class Column(BaseModel):
    """Column definition"""
    column_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    type: ColumnType
    description: Optional[str] = None
    nullable: bool = True
    mandatory: bool = False
    default_value: Optional[Any] = None
    constraints: ColumnConstraints = Field(default_factory=ColumnConstraints)
    foreign_key_reference: Optional[ForeignKeyReference] = None

class Relationship(BaseModel):
    """Relationship between tables"""
    relationship_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: Optional[str] = None
    type: RelationshipType
    from_column_id: str
    to_table_id: str
    to_column_id: str

class TableConstraints(BaseModel):
    """Table-level constraints"""
    require_primary_key: bool = False
    allow_duplicates: bool = True
    unique_constraints: List[List[str]] = Field(default_factory=list)

class Table(BaseModel):
    """Table definition"""
    table_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    description: Optional[str] = None
    columns: List[Column] = Field(default_factory=list)
    relationships: List[Relationship] = Field(default_factory=list)
    constraints: TableConstraints = Field(default_factory=TableConstraints)
    
    def get_primary_key_columns(self) -> List[Column]:
        """Get all primary key columns"""
        return [col for col in self.columns if col.constraints.primary_key]
    
    def get_foreign_key_columns(self) -> List[Column]:
        """Get all foreign key columns"""
        return [col for col in self.columns if col.constraints.foreign_key]
    
    def has_primary_key(self) -> bool:
        """Check if table has at least one primary key column"""
        return len(self.get_primary_key_columns()) > 0
    
    def get_column_by_name(self, name: str) -> Optional[Column]:
        """Get a column by its name"""
        return next((col for col in self.columns if col.name == name), None)

class Schema(BaseModel):
    """Schema definition"""
    schema_id: str = Field(default_factory=lambda: str(uuid.uuid4()))
    name: str
    description: Optional[str] = None
    created_at: datetime = Field(default_factory=datetime.now)
    updated_at: datetime = Field(default_factory=datetime.now)
    processing_order: List[str] = Field(default_factory=list)
    tables: List[Table] = Field(default_factory=list)
    
    def update_timestamp(self):
        """Update the updated_at timestamp"""
        self.updated_at = datetime.now()
    
    def get_table_by_id(self, table_id: str) -> Optional[Table]:
        """Get a table by its ID"""
        return next((table for table in self.tables if table.table_id == table_id), None)
    
    def get_column_by_id(self, table_id: str, column_id: str) -> Optional[Column]:
        """Get a column by its ID within a specific table"""
        table = self.get_table_by_id(table_id)
        if table:
            return next((column for column in table.columns if column.column_id == column_id), None)
        return None
    
    def validate_processing_order(self) -> bool:
        """Validate that processing order contains all table IDs"""
        table_ids = {table.table_id for table in self.tables}
        processing_ids = set(self.processing_order)
        return table_ids == processing_ids
    
    def get_table_dependencies(self) -> dict:
        """Get table dependencies based on relationships"""
        dependencies = {}
        
        for table in self.tables:
            dependencies[table.table_id] = set()
            
            # Check relationships where this table references others
            for relationship in table.relationships:
                if relationship.to_table_id != table.table_id:
                    dependencies[table.table_id].add(relationship.to_table_id)
        
        return dependencies

# Request/Response Models for API

class CreateSchemaRequest(BaseModel):
    """Request model for creating a schema"""
    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=1000)

class UpdateSchemaRequest(BaseModel):
    """Request model for updating a schema"""
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=1000)
    tables: Optional[List[dict]] = None
    processing_order: Optional[List[str]] = None
    processing_order_set: Optional[bool] = None
    table_count: Optional[int] = None

class CreateTableRequest(BaseModel):
    """Request model for creating a table"""
    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = Field(None, max_length=1000)

class CreateColumnRequest(BaseModel):
    """Request model for creating a column"""
    name: str = Field(..., min_length=1, max_length=200)
    type: ColumnType
    description: Optional[str] = Field(None, max_length=1000)
    nullable: bool = True
    mandatory: bool = False
    primary_key: bool = False
    foreign_key: bool = False
    unique: bool = False
    default_value: Optional[Any] = None

class SchemaResponse(BaseModel):
    """Response model for schema data"""
    schema_id: str
    name: str
    description: Optional[str]
    created_at: datetime
    updated_at: datetime
    table_count: int
    processing_order_set: bool
    processing_order: List[str] = Field(default_factory=list)
    tables: List[dict] = Field(default_factory=list)
    
    @classmethod
    def from_schema(cls, schema: Schema) -> "SchemaResponse":
        """Create response from schema model"""
        return cls(
            schema_id=schema.schema_id,
            name=schema.name,
            description=schema.description,
            created_at=schema.created_at,
            updated_at=schema.updated_at,
            table_count=len(schema.tables),
            processing_order_set=len(schema.processing_order) > 0,
            processing_order=schema.processing_order,
            tables=[
                {
                    "table_id": table.table_id,
                    "name": table.name,
                    "description": table.description,
                    "column_count": len(table.columns),
                    "has_primary_key": table.has_primary_key(),
                    "primary_key_required": table.constraints.require_primary_key,
                    "relationship_count": len(table.relationships),
                }
                for table in schema.tables
            ]
        )

class ValidationError(BaseModel):
    """Validation error model"""
    type: str
    message: str
    table_id: Optional[str] = None
    column_id: Optional[str] = None
    relationship_id: Optional[str] = None

class ValidationWarning(BaseModel):
    """Validation warning model"""
    type: str
    message: str
    table_id: Optional[str] = None
    column_id: Optional[str] = None

class ValidationSuggestion(BaseModel):
    """Validation suggestion model"""
    type: str
    message: str
    action: Optional[str] = None
    table_id: Optional[str] = None
    column_id: Optional[str] = None

class ValidationResponse(BaseModel):
    """Response model for schema validation"""
    is_valid: bool
    errors: List[ValidationError] = Field(default_factory=list)
    warnings: List[ValidationWarning] = Field(default_factory=list)
    suggestions: List[ValidationSuggestion] = Field(default_factory=list)

# User/Storage Models for DynamoDB

class UserSchemaMetadata(BaseModel):
    """Metadata stored in DynamoDB for user schemas"""
    user_id: str
    schema_id: str
    name: str
    description: Optional[str]
    created_at: str  # ISO format string for DynamoDB
    updated_at: str  # ISO format string for DynamoDB
    table_count: int
    s3_key: str  # S3 key where the full schema is stored
    
    @classmethod
    def from_schema(cls, user_id: str, schema: Schema, s3_key: str) -> "UserSchemaMetadata":
        """Create metadata from schema"""
        return cls(
            user_id=user_id,
            schema_id=schema.schema_id,
            name=schema.name,
            description=schema.description,
            created_at=schema.created_at.isoformat(),
            updated_at=schema.updated_at.isoformat(),
            table_count=len(schema.tables),
            s3_key=s3_key
        )
    
    def to_dynamodb_item(self) -> dict:
        """Convert to DynamoDB item format"""
        return {
            'user_id': self.user_id,
            'schema_id': self.schema_id,
            'name': self.name,
            'description': self.description,
            'created_at': self.created_at,
            'updated_at': self.updated_at,
            'table_count': self.table_count,
            's3_key': self.s3_key
        }
    
    @classmethod
    def from_dynamodb_item(cls, item: dict) -> "UserSchemaMetadata":
        """Create from DynamoDB item"""
        return cls(
            user_id=item['user_id'],
            schema_id=item['schema_id'],
            name=item['name'],
            description=item.get('description'),
            created_at=item['created_at'],
            updated_at=item['updated_at'],
            table_count=item['table_count'],
            s3_key=item['s3_key']
        )
