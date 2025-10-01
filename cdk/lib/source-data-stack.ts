import {
  RemovalPolicy,
  StackProps,
  Stack,
  CfnOutput,
  Duration,
} from "aws-cdk-lib";
import { Construct } from "constructs";
import { Table, AttributeType, BillingMode } from "aws-cdk-lib/aws-dynamodb";
import { Runtime, LayerVersion } from "aws-cdk-lib/aws-lambda";
import { PythonFunction } from "@aws-cdk/aws-lambda-python-alpha";
import { UserPool, UserPoolClient } from "aws-cdk-lib/aws-cognito";
import { SecureBucket } from "./constructs/secure-bucket";
import { PolicyStatement, Effect } from "aws-cdk-lib/aws-iam";
import path = require("path");
import {
  CDK_CONSTRUCT_NAME_PREFIX,
  BEDROCK_MODEL_ID,
  BEDROCK_MAX_TOKENS,
  ENABLE_GENAI,
  BEDROCK_CLIENT_REGION,
} from "../common/constants";

export interface SourceDataStackProps extends StackProps {
  stage: string;
  schemaTable: Table;
  migrationTable: Table;
  etlBucket: SecureBucket;
  schemaBucket: SecureBucket;
  userPool: UserPool;
  userPoolClient: UserPoolClient;
}

export class SourceDataStack extends Stack {
  public readonly sourceDataTable: Table;
  public readonly aiAnalysisJobsTable: Table;
  public readonly apiLambda: PythonFunction;

  constructor(scope: Construct, id: string, props: SourceDataStackProps) {
    super(scope, id, props);

    this.sourceDataTable = new Table(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}SourceDataAnalysisProcessing`,
      {
        partitionKey: {
          name: "file_id",
          type: AttributeType.STRING,
        },
        sortKey: {
          name: "migration_id",
          type: AttributeType.STRING,
        },
        billingMode: BillingMode.PAY_PER_REQUEST,
        removalPolicy:
          props.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      }
    );

    // Create DynamoDB table for tracking AI analysis jobs
    this.aiAnalysisJobsTable = new Table(this, "AIAnalysisJobsTable", {
      tableName: `${CDK_CONSTRUCT_NAME_PREFIX}AIAnalysisJobs`,
      partitionKey: { name: "job_id", type: AttributeType.STRING },
      billingMode: BillingMode.PAY_PER_REQUEST,
      removalPolicy: RemovalPolicy.DESTROY,
    });

    this.apiLambda = new PythonFunction(this, "SourceDataApiLambda", {
      entry: path.join(__dirname, "./lambdas/source-data"),
      index: "api/main.py",
      handler: "lambda_handler",
      timeout: Duration.seconds(15 * 60),
      memorySize: 1024 * 8,
      runtime: Runtime.PYTHON_3_11,
      layers: [
        LayerVersion.fromLayerVersionArn(
          this,
          "AWSSDKPandasLayer",
          `arn:aws:lambda:${
            Stack.of(this).region
          }:336392948345:layer:AWSSDKPandas-Python311:13`
        ),
      ],
      environment: {
        SOURCE_TABLE_NAME: this.sourceDataTable.tableName,
        SCHEMA_TABLE_NAME: props.schemaTable.tableName,
        MIGRATION_TABLE_NAME: props.migrationTable.tableName,
        ETL_BUCKET_NAME: props.etlBucket.bucketName,
        SCHEMA_BUCKET: props.schemaBucket.bucketName,
        AI_ANALYSIS_JOBS_TABLE: this.aiAnalysisJobsTable.tableName,
        STAGE: props.stage,
        FRONTEND_ORIGIN: props.stage === "dev" ? "http://localhost:5173" : "",
        USER_POOL_ID: props.userPool.userPoolId,
        CLIENT_ID: props.userPoolClient.userPoolClientId,
        REGION: Stack.of(this).region,
        USE_LOCALSTACK: "false", // Force production AWS services
        ENABLE_GENAI,
        BEDROCK_MODEL_ID: BEDROCK_MODEL_ID,
        BEDROCK_REGION: BEDROCK_CLIENT_REGION,
        BEDROCK_MAX_TOKENS: BEDROCK_MAX_TOKENS,
      },
      bundling: {
        assetExcludes: [".venv", "__pycache__", "*.pyc", ".git"],
      },
    });

    this.sourceDataTable.grantReadWriteData(this.apiLambda);
    this.aiAnalysisJobsTable.grantReadWriteData(this.apiLambda);
    props.etlBucket.grantReadWrite(this.apiLambda);
    props.migrationTable.grantReadData(this.apiLambda);
    props.schemaTable.grantReadData(this.apiLambda);
    props.schemaBucket.grantReadWrite(this.apiLambda);

    // Grant Bedrock permissions for AI analysis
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

    new CfnOutput(this, "SourceDataProcessingTable", {
      value: this.sourceDataTable.tableName,
      description: "The name of the source data processing table",
    });
  }
}
