import { StackProps, Stack, Duration, RemovalPolicy } from "aws-cdk-lib";
import { Construct } from "constructs";
import { PythonFunction } from "@aws-cdk/aws-lambda-python-alpha";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { UserPool, UserPoolClient } from "aws-cdk-lib/aws-cognito";
import { SecureBucket } from "./constructs/secure-bucket";
import { PolicyStatement, Effect } from "aws-cdk-lib/aws-iam";
import path = require("path");
import { Table, AttributeType, BillingMode } from "aws-cdk-lib/aws-dynamodb";
import {
  CDK_CONSTRUCT_NAME_PREFIX,
  BEDROCK_MODEL_ID,
  BEDROCK_MAX_TOKENS,
  USE_LOCALSTACK,
  ENABLE_GENAI,
  BEDROCK_CLIENT_REGION,
} from "../common/constants";

export interface MappingDataStackProps extends StackProps {
  stage: string;
  schemaTable: Table;
  schemaBucket: SecureBucket;
  migrationTable: Table;
  etlBucket: SecureBucket;
  userPool: UserPool;
  userPoolClient: UserPoolClient;
}

export class MappingDataStack extends Stack {
  public readonly apiLambda: PythonFunction;
  public readonly mappingJobsTable: Table;

  constructor(scope: Construct, id: string, props: MappingDataStackProps) {
    super(scope, id, props);

    // Create DynamoDB table for tracking mapping generation jobs
    this.mappingJobsTable = new Table(this, "MappingJobsTable", {
      tableName: `${CDK_CONSTRUCT_NAME_PREFIX}MappingJobs`,
      partitionKey: { name: "job_id", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.apiLambda = new PythonFunction(this, "MappingsDataApiLambda", {
      entry: path.join(__dirname, "./lambdas/mappings"),
      index: "api/main.py",
      handler: "lambda_handler",
      timeout: Duration.seconds(15 * 60),
      memorySize: 2048,
      runtime: Runtime.PYTHON_3_11,
      environment: {
        ETL_BUCKET_NAME: props.etlBucket.bucketName,
        STAGE: props.stage,
        FRONTEND_ORIGIN: props.stage === "dev" ? "http://localhost:5173" : "",
        USER_POOL_ID: props.userPool.userPoolId,
        CLIENT_ID: props.userPoolClient.userPoolClientId,
        SCHEMA_TABLE: props.schemaTable.tableName,
        SCHEMA_BUCKET: props.schemaBucket.bucketName,
        MIGRATION_TABLE: props.migrationTable.tableName,
        MAPPING_JOBS_TABLE: this.mappingJobsTable.tableName,
        REGION: Stack.of(this).region,
        ENABLE_GENAI,
        USE_LOCALSTACK,
        BEDROCK_MODEL_ID: BEDROCK_MODEL_ID,
        BEDROCK_REGION: BEDROCK_CLIENT_REGION,
        BEDROCK_MAX_TOKENS: BEDROCK_MAX_TOKENS,
      },
      bundling: {
        assetExcludes: [".venv", "__pycache__", "*.pyc", ".git"],
      },
    });

    props.etlBucket.grantReadWrite(this.apiLambda);
    props.schemaBucket.grantRead(this.apiLambda);
    props.migrationTable.grantReadWriteData(this.apiLambda);
    props.schemaTable.grantReadData(this.apiLambda);
    this.mappingJobsTable.grantReadWriteData(this.apiLambda);

    // Grant Bedrock permissions for GenAI model invocation for use in mapping suggestions
    this.apiLambda.addToRolePolicy(
      new PolicyStatement({
        effect: Effect.ALLOW,
        actions: [
          "bedrock:InvokeModel",
          "bedrock:InvokeModelWithResponseStream",
        ],
        resources: [`*`],
      })
    );
  }
}
