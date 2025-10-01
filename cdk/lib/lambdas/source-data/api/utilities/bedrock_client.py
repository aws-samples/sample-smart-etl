import os
import json
import logging
from typing import Dict, List, Any, Optional
from botocore.exceptions import ClientError
from .config import config, aws_client_factory

logger = logging.getLogger(__name__)

class BedrockAnalysisClient:
    """Client for AWS Bedrock to perform AI analysis of source data vs target schema"""
    
    def __init__(self):        
        self.bedrock_client = aws_client_factory.create_bedrock_client()
        self.model_id = config.bedrock_model_id
        
        logger.info(f"✅ Bedrock analysis client initialized")
        logger.info(f"✅ Using region: {config.bedrock_region}, Model: {config.bedrock_model_id}")

    def analyze_data_compatibility(self, source_data: Dict[str, Any], target_schema: Dict[str, Any], 
                                 user_context: str = "") -> Dict[str, Any]:
        """Analyze compatibility between source data and target schema"""
        
        logger.info("🔍 Starting AI data compatibility analysis")
        logger.info(f"📊 Source data tables: {len(source_data.get('tables', []))}")
        logger.info(f"🎯 Target schema tables: {len(target_schema.get('tables', []))}")
        logger.info(f"📝 User context length: {len(user_context)} chars")
        
        prompt = self._create_analysis_prompt(source_data, target_schema, user_context)
        logger.info(f"📋 Generated prompt length: {len(prompt)} chars")
        
        try:
            logger.info(f"🤖 Invoking Bedrock model: {self.model_id}")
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
            logger.info("✅ Bedrock model invocation successful")
            
            response_body = json.loads(response['body'].read())
            content = response_body['content'][0]['text']
            logger.info(f"📄 Received response length: {len(content)} chars")
            logger.debug(f"📄 Raw response content: {content[:500]}...")
            
            result = self._parse_analysis_response(content)
            logger.info(f"✅ Analysis completed with score: {result.get('overall_score', 'unknown')}")
            return result
            
        except ClientError as e:
            logger.error(f"❌ Bedrock API error: {str(e)}")
            logger.error(f"❌ Error code: {e.response.get('Error', {}).get('Code', 'Unknown')}")
            return self._create_fallback_analysis()
        except Exception as e:
            logger.error(f"❌ Analysis error: {str(e)}")
            logger.exception("Full error traceback:")
            return self._create_fallback_analysis()

    def _create_analysis_prompt(self, source_data: Dict[str, Any], target_schema: Dict[str, Any], 
                              user_context: str) -> str:
        """Create prompt for data compatibility analysis"""
        
        logger.info("📝 Creating analysis prompt")
        # Summarize source data structure
        source_summary = self._summarize_source_data(source_data)
        logger.info(f"📊 Source summary length: {len(source_summary)} chars")
        
        # Summarize target schema
        target_summary = self._summarize_target_schema(target_schema)
        logger.info(f"🎯 Target summary length: {len(target_summary)} chars")
        
        user_context_section = f"\nADDITIONAL CONTEXT FROM USER:\n{user_context}\n" if user_context.strip() else ""
        
        return f"""You are an expert data migration analyst. Analyze the compatibility between source data and target schema for a data migration project.

SOURCE DATA STRUCTURE:
{source_summary}

TARGET SCHEMA REQUIREMENTS:
{target_summary}
{user_context_section}
ANALYSIS TASK:
Provide a comprehensive assessment of data migration feasibility, including:
1. Overall compatibility score (0-100)
2. Critical issues that would prevent migration
3. Data quality concerns
4. Missing data requirements
5. Transformation complexity
6. Recommendations for successful migration

RESPOND WITH EXACTLY THIS JSON FORMAT:
{{
  "overall_score": compatibility_score_0_to_100,
  "compatibility_level": "excellent|good|fair|poor",
  "critical_issues": [
    {{
      "issue": "description_of_critical_issue",
      "impact": "high|medium|low",
      "affected_tables": ["table1", "table2"],
      "recommendation": "specific_action_to_resolve"
    }}
  ],
  "data_quality_concerns": [
    {{
      "concern": "description_of_quality_issue",
      "severity": "high|medium|low",
      "affected_fields": ["field1", "field2"],
      "suggestion": "improvement_recommendation"
    }}
  ],
  "missing_requirements": [
    {{
      "requirement": "missing_data_or_field",
      "target_field": "target_field_name",
      "criticality": "required|optional",
      "workaround": "possible_solution_or_default_value"
    }}
  ],
  "transformation_complexity": {{
    "level": "simple|moderate|complex",
    "main_challenges": ["challenge1", "challenge2"],
    "estimated_effort": "low|medium|high"
  }},
  "recommendations": [
    {{
      "priority": "high|medium|low",
      "action": "specific_recommendation",
      "rationale": "why_this_is_important"
    }}
  ],
  "summary": "brief_overall_assessment_paragraph"
}}

Focus on practical migration concerns and actionable recommendations."""

    def _summarize_source_data(self, source_data: Dict[str, Any]) -> str:
        """Create a concise summary of source data structure optimized for token efficiency"""
        summary_parts = []
        
        tables = source_data.get('tables', [])
        summary_parts.append(f"Total tables: {len(tables)}")
        
        for table in tables[:5]:  # Limit to 5 tables to reduce tokens
            table_name = table.get('name', 'Unknown')
            columns = table.get('columns', [])
            row_count = table.get('row_count', 0)
            
            # Calculate overall data quality
            if columns:
                avg_completeness = sum(col.get('completeness_pct', 0) for col in columns) / len(columns)
                avg_uniqueness = sum(col.get('uniqueness_pct', 0) for col in columns) / len(columns)
            else:
                avg_completeness = avg_uniqueness = 0
            
            column_summary = []
            for col in columns[:15]:  # Limit to 15 columns
                col_name = col.get('name', '')
                col_type = col.get('type', '')
                completeness = col.get('completeness_pct', 0)
                sample_values = col.get('sample_values', [])[:2]  # Only 2 samples
                
                col_info = f"{col_name} ({col_type}, {completeness}% complete)"
                if sample_values:
                    col_info += f" eg: {sample_values}"
                column_summary.append(col_info)
            
            # Add sample data summary (not full rows)
            sample_data = table.get('sample_data', [])
            sample_summary = f"Sample: {len(sample_data)} rows" if sample_data else "No sample data"
            
            table_info = f"\nTable: {table_name} ({row_count} rows, {avg_completeness:.1f}% avg completeness)\n{sample_summary}\nColumns:\n" + "\n".join([f"  - {col}" for col in column_summary])
            summary_parts.append(table_info)
        
        if len(tables) > 5:
            summary_parts.append(f"\n... and {len(tables) - 5} more tables")
        
        return "\n".join(summary_parts)

    def _summarize_target_schema(self, target_schema: Dict[str, Any]) -> str:
        """Create a concise summary of target schema requirements"""
        summary_parts = []
        
        tables = target_schema.get('tables', [])
        summary_parts.append(f"Target tables required: {len(tables)}")
        
        for table in tables:
            table_name = table.get('name', 'Unknown')
            columns = table.get('columns', [])
            
            required_columns = []
            for col in columns:
                col_name = col.get('name', '')
                col_type = col.get('type', '')
                nullable = col.get('nullable', True)
                
                col_info = f"{col_name} ({col_type})"
                if not nullable:
                    col_info += " - REQUIRED"
                required_columns.append(col_info)
            
            table_info = f"\nTarget Table: {table_name}\nRequired Fields:\n" + "\n".join([f"  - {col}" for col in required_columns])
            summary_parts.append(table_info)
        
        return "\n".join(summary_parts)

    def _parse_analysis_response(self, content: str) -> Dict[str, Any]:
        """Parse the JSON response from Bedrock"""
        logger.info("🔍 Parsing analysis response")
        try:
            # Extract JSON from the response
            start_idx = content.find('{')
            end_idx = content.rfind('}') + 1
            
            if start_idx == -1 or end_idx == 0:
                logger.error("❌ No JSON found in response")
                raise ValueError("No JSON found in response")
                
            json_str = content[start_idx:end_idx]
            logger.info(f"📄 Extracted JSON length: {len(json_str)} chars")
            result = json.loads(json_str)
            logger.info("✅ JSON parsing successful")
            
            # Validate required fields
            required_fields = ['overall_score', 'compatibility_level', 'summary']
            for field in required_fields:
                if field not in result:
                    result[field] = self._get_default_value(field)
            
            return result
            
        except Exception as e:
            logger.error(f"❌ Failed to parse analysis response: {str(e)}")
            logger.error(f"❌ Content preview: {content[:200]}...")
            return self._create_fallback_analysis()

    def _get_default_value(self, field: str) -> Any:
        """Get default value for missing fields"""
        defaults = {
            'overall_score': 50,
            'compatibility_level': 'fair',
            'critical_issues': [],
            'data_quality_concerns': [],
            'missing_requirements': [],
            'transformation_complexity': {'level': 'moderate', 'main_challenges': [], 'estimated_effort': 'medium'},
            'recommendations': [],
            'summary': 'Analysis completed with limited information.'
        }
        return defaults.get(field, '')

    def _create_fallback_analysis(self) -> Dict[str, Any]:
        """Create fallback analysis when AI fails"""
        logger.warning("⚠️ Creating fallback analysis due to AI failure")
        return {
            'overall_score': 50,
            'compatibility_level': 'fair',
            'critical_issues': [{
                'issue': 'AI analysis unavailable',
                'impact': 'medium',
                'affected_tables': [],
                'recommendation': 'Perform manual analysis'
            }],
            'data_quality_concerns': [],
            'missing_requirements': [],
            'transformation_complexity': {
                'level': 'moderate',
                'main_challenges': ['Analysis unavailable'],
                'estimated_effort': 'medium'
            },
            'recommendations': [{
                'priority': 'high',
                'action': 'Perform manual data compatibility review',
                'rationale': 'AI analysis was not available'
            }],
            'summary': 'AI analysis was not available. Manual review recommended.'
        }