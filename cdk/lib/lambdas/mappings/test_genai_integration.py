#!/usr/bin/env python3
"""
Simple test script to verify GenAI integration works
Run this locally to test the Bedrock integration before deployment
"""

import os
import sys
import json
from typing import Dict, Any

# Add the api directory to the path
sys.path.append(os.path.join(os.path.dirname(__file__), 'api'))

def test_bedrock_client():
    """Test the Bedrock client with sample data"""
    try:
        from api.utilities.bedrock_client import BedrockMappingClient
        
        # Sample schemas for testing
        source_schema = {
            "tables": [
                {
                    "table_id": "customers",
                    "table_name": "customers", 
                    "columns": [
                        {"name": "customer_id", "column_id": "cust_id", "data_type": "integer"},
                        {"name": "first_name", "column_id": "fname", "data_type": "string", "sample_values": ["John", "Jane", "Bob"]},
                        {"name": "last_name", "column_id": "lname", "data_type": "string", "sample_values": ["Smith", "Doe", "Johnson"]},
                        {"name": "email_address", "column_id": "email", "data_type": "string", "sample_values": ["john@example.com", "jane@test.com"]},
                        {"name": "phone_number", "column_id": "phone", "data_type": "string", "sample_values": ["555-1234", "555-5678"]}
                    ]
                }
            ]
        }
        
        target_schema = {
            "tables": [
                {
                    "name": "users",
                    "columns": [
                        {"name": "user_id", "type": "integer"},
                        {"name": "full_name", "type": "string"},
                        {"name": "email", "type": "string"},
                        {"name": "contact_phone", "type": "string"}
                    ]
                }
            ]
        }
        
        source_columns = []
        for table in source_schema['tables']:
            for col in table['columns']:
                source_columns.append({
                    'column_name': col['name'],
                    'column_id': col['column_id'],
                    'data_type': col['data_type'],
                    'table_id': table['table_id'],
                    'table_name': table['table_name'],
                    'sample_values': col.get('sample_values', [])
                })
        
        print("Testing Bedrock GenAI integration...")
        print(f"Source columns: {len(source_columns)}")
        
        client = BedrockMappingClient()
        
        # Test mapping for each target field
        for target_table in target_schema['tables']:
            for target_col in target_table['columns']:
                target_field = target_col['name']
                target_type = target_col['type']
                
                print(f"\nTesting mapping for: {target_field} ({target_type})")
                
                result = client.generate_mapping_suggestions(
                    source_schema, target_schema, target_field, target_type, source_columns
                )
                
                print(f"  Suggested source: {result.get('source_field', 'None')}")
                print(f"  Confidence: {result.get('confidence', 0)}%")
                print(f"  Mapping type: {result.get('mapping_type', 'unknown')}")
                print(f"  Transformation: {result.get('transformation_rule', 'None')}")
                print(f"  Reasoning: {result.get('reasoning', 'No reasoning provided')}")
        
        print("\n✅ GenAI integration test completed successfully!")
        return True
        
    except ImportError as e:
        print(f"❌ Import error: {e}")
        print("Make sure you're running this from the correct directory")
        return False
    except Exception as e:
        print(f"❌ Test failed: {e}")
        return False

def test_fallback_logic():
    """Test the fallback logic when GenAI is disabled"""
    try:
        # Set environment to disable GenAI
        os.environ['ENABLE_GENAI'] = 'false'
        
        from api.routers.mappings import generate_schema_mappings
        
        # Sample schemas
        source_schema = {
            "tables": [
                {
                    "table_id": "customers",
                    "table_name": "customers",
                    "columns": [
                        {"name": "customer_id", "column_id": "cust_id", "data_type": "integer"},
                        {"name": "email_address", "column_id": "email", "data_type": "string"}
                    ]
                }
            ]
        }
        
        target_schema = {
            "tables": [
                {
                    "name": "users",
                    "columns": [
                        {"name": "user_id", "type": "integer"},
                        {"name": "email", "type": "string"}
                    ]
                }
            ]
        }
        
        print("\nTesting fallback logic (GenAI disabled)...")
        result = generate_schema_mappings(source_schema, target_schema)
        
        print(f"Generated mappings for {len(result)} tables")
        for table_name, table_mapping in result.items():
            print(f"  Table: {table_name}")
            for field_mapping in table_mapping['field_mappings']:
                print(f"    {field_mapping['target_field']} -> {field_mapping['source_field']} (confidence: {field_mapping['confidence']})")
        
        print("✅ Fallback logic test completed successfully!")
        return True
        
    except Exception as e:
        print(f"❌ Fallback test failed: {e}")
        return False

if __name__ == "__main__":
    print("🧪 Testing GenAI ETL Mapping Integration")
    print("=" * 50)
    
    # Test fallback first (doesn't require AWS credentials)
    fallback_success = test_fallback_logic()
    
    # Test GenAI integration (requires AWS credentials and Bedrock access)
    if os.environ.get('AWS_PROFILE') or os.environ.get('AWS_ACCESS_KEY_ID'):
        genai_success = test_bedrock_client()
    else:
        print("\n⚠️  Skipping GenAI test - no AWS credentials found")
        print("Set AWS_PROFILE or AWS credentials to test Bedrock integration")
        genai_success = True  # Don't fail the test for missing credentials
    
    if fallback_success and genai_success:
        print("\n🎉 All tests passed!")
        sys.exit(0)
    else:
        print("\n💥 Some tests failed!")
        sys.exit(1)
