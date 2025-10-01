import os
import boto3
from fastapi import APIRouter, HTTPException, Request
from typing import List
from api.schema.schema import Schema
from api.schema.user import User

router = APIRouter()


# This would connect to your schema DynamoDB table
# For now, we'll return mock data since the schema table setup isn't shown
@router.get("/", response_model=List[Schema])
@router.get("", response_model=List[Schema])
async def get_schemas(request: Request):
    """Get all available schemas"""
    current_user: User = request.state.current_user
    
    # Mock schemas - replace with actual DynamoDB query
    mock_schemas = [
        Schema(id="schema-001", name="Customer Schema", description="Customer data schema"),
        Schema(id="schema-002", name="Product Schema", description="Product catalog schema"),
        Schema(id="schema-003", name="Order Schema", description="Order processing schema"),
    ]
    
    return mock_schemas