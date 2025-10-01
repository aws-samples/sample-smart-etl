import os
import json
import logging
import time
from typing import Dict, List, Any, Optional
from botocore.exceptions import ClientError
from .config import config, aws_client_factory

logger = logging.getLogger(__name__)

class BedrockMappingClient:
    """Client for AWS Bedrock to generate intelligent schema mappings"""
    
    def __init__(self):        
        # Create Bedrock client using the factory (always uses real AWS, never LocalStack)
        self.bedrock_client = aws_client_factory.create_bedrock_client()
        self.model_id = config.bedrock_model_id
        
        logger.info(f"✅ Bedrock client initialized for real AWS access")
        logger.info(f"✅ Using region: {config.bedrock_region}, Model: {config.bedrock_model_id}")

    def generate_batch_mapping_suggestions(self, target_fields: List[Dict[str, Any]], source_columns: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Use Claude to suggest mappings for multiple target fields in one call"""
        
        prompt = self._create_batch_mapping_prompt(target_fields, source_columns)
        
        try:
            response = self.bedrock_client.invoke_model(
                modelId=self.model_id,
                body=json.dumps({
                    "anthropic_version": "bedrock-2023-05-31",
                    "max_tokens": 4000,
                    "temperature": 0.1,
                    "messages": [
                        {
                            "role": "user",
                            "content": prompt
                        }
                    ]
                })
            )
            
            response_body = json.loads(response['body'].read())
            content = response_body['content'][0]['text']
            
            return self._parse_batch_bedrock_response(content, target_fields)
            
        except ClientError as e:
            error_code = e.response['Error']['Code']
            if error_code == 'ThrottlingException':
                logger.warning(f"Bedrock throttling for batch mapping, retrying...")
                time.sleep(1)
                try:
                    response = self.bedrock_client.invoke_model(
                        modelId=self.model_id,
                        body=json.dumps({
                            "anthropic_version": "bedrock-2023-05-31",
                            "max_tokens": 4000,
                            "temperature": 0.1,
                            "messages": [
                                {
                                    "role": "user",
                                    "content": prompt
                                }
                            ]
                        })
                    )
                    response_body = json.loads(response['body'].read())
                    content = response_body['content'][0]['text']
                    return self._parse_batch_bedrock_response(content, target_fields)
                except Exception:
                    pass
            
            logger.error(f"Bedrock API error: {str(e)}")
            return self._create_fallback_mappings(target_fields)
        except Exception as e:
            logger.error(f"Bedrock API error: {str(e)}")
            return self._create_fallback_mappings(target_fields)
    
    def _create_batch_mapping_prompt(self, target_fields: List[Dict[str, Any]], source_columns: List[Dict[str, Any]]) -> str:
        """Create a prompt for batch mapping analysis"""
        
        # Limit source columns to avoid token limits
        limited_sources = source_columns[:50]
        
        target_context = "\n".join([
            f"- {field['name']} ({field['type']})"
            for field in target_fields
        ])
        
        source_context = "\n".join([
            f"- {col['column_name']} ({col['data_type']}) from {col['table_name']}"
            + (f" - samples: {col['sample_values'][:2]}" if col.get('sample_values') else "")
            for col in limited_sources
        ])
        
        return f"""You are an expert data mapping analyst. Analyze the following schema mapping scenario and provide the best source field matches for ALL target fields.

TARGET FIELDS TO MAP:
{target_context}

AVAILABLE SOURCE COLUMNS:
{source_context}

TASK: For each target field, find the best source column match and provide analysis.

RESPOND WITH EXACTLY THIS JSON ARRAY FORMAT:
[
  {{
    "target_field": "exact_target_field_name",
    "source_field": "exact_source_column_name_or_empty_string",
    "confidence": confidence_score_0_to_100,
    "mapping_type": "direct|transformation|natural_language|constant",
    "transformation_rule": "specific_rule_or_empty_string",
    "reasoning": "brief_explanation_of_choice"
  }}
]

MAPPING RULES:
- "direct": Same data type, minimal transformation needed
- "transformation": Different types or format changes needed

TRANSFORMATION RULES:
- FORMAT_PHONE: For phone number formatting
- FORMAT_DATE: For date/time formatting
- CAST_INT/CAST_FLOAT/CAST_STRING: Type conversions
- TRIM: Remove whitespace
- LOWER/UPPER: Case conversion
- Empty string if no transformation needed

Provide one mapping object for each target field. Consider field names, data types, and semantic meaning."""


    
    def _parse_batch_bedrock_response(self, content: str, target_fields: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Parse the batch JSON response from Bedrock"""
        try:
            # Extract JSON array from the response
            start_idx = content.find('[')
            end_idx = content.rfind(']') + 1
            
            if start_idx == -1 or end_idx == 0:
                raise ValueError("No JSON array found in response")
                
            json_str = content[start_idx:end_idx]
            results = json.loads(json_str)
            
            # Validate and normalize each result
            normalized_results = []
            for result in results:
                normalized = {
                    "target_field": result.get("target_field", ""),
                    "source_field": result.get("source_field", ""),
                    "confidence": int(result.get("confidence", 0)),
                    "mapping_type": result.get("mapping_type", "direct"),
                    "transformation_rule": result.get("transformation_rule", ""),
                    "reasoning": result.get("reasoning", "")
                }
                normalized_results.append(normalized)
            
            return normalized_results
            
        except Exception as e:
            logger.error(f"Failed to parse batch Bedrock response: {str(e)}")
            return self._create_fallback_mappings(target_fields)
    
    def _create_fallback_mappings(self, target_fields: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
        """Create fallback mappings when AI fails"""
        return [
            {
                "target_field": field["name"],
                "source_field": "",
                "confidence": 0,
                "mapping_type": "direct",
                "transformation_rule": "",
                "reasoning": "AI analysis failed"
            }
            for field in target_fields
        ]
    
    def optimize_prompt(self, user_prompt: str) -> str:
        """Use Claude to optimize a user's natural language prompt for better LLM processing"""
        
        optimization_prompt = f"""You are an expert prompt engineer. Optimize the following user prompt to be clearer, more specific, and better structured for LLM processing while preserving all placeholder values like {{table.column}} exactly as they are.

Original prompt:
{user_prompt}

Optimize this prompt to:
1. Be more specific and actionable
2. Use clear, unambiguous language
3. Preserve ALL placeholder values {{}} exactly as written
4. Maintain the original intent
5. Make it suitable for data transformation context

Return only the optimized prompt without explanation:"""
        
        try:
            response = self.bedrock_client.invoke_model(
                modelId=self.model_id,
                body=json.dumps({
                    "anthropic_version": "bedrock-2023-05-31",
                    "max_tokens": 1000,
                    "temperature": 0.1,
                    "messages": [
                        {
                            "role": "user",
                            "content": optimization_prompt
                        }
                    ]
                })
            )
            
            response_body = json.loads(response['body'].read())
            optimized_prompt = response_body['content'][0]['text'].strip()
            
            return optimized_prompt
            
        except Exception as e:
            logger.error(f"Prompt optimization failed: {str(e)}")
            return user_prompt  # Return original if optimization fails
