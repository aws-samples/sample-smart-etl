import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  StackProps,
} from "aws-cdk-lib";
import { HttpMethods } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { SecureBucket } from "./constructs/secure-bucket";
import { AttributeType, BillingMode, Table } from "aws-cdk-lib/aws-dynamodb";
import { UserPool, UserPoolClient } from "aws-cdk-lib/aws-cognito";
import { Vpc, SubnetType } from "aws-cdk-lib/aws-ec2";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";
import { PythonFunction } from "@aws-cdk/aws-lambda-python-alpha";
import path = require("path");
import { Runtime } from "aws-cdk-lib/aws-lambda";

export interface AnzPrototypingSmartetlStackProps extends StackProps {
  stage: string;
  userPool: UserPool;
  userPoolClient: UserPoolClient;
}

export class BaseStack extends Stack {
  public readonly etlBucket: SecureBucket;
  public readonly etlStatusTable: Table;
  public readonly codeGenerationTable: Table;
  public readonly executionStateTable: Table;
  public readonly apiLambda: PythonFunction;
  public readonly vpc: Vpc;

  constructor(
    scope: Construct,
    id: string,
    props: AnzPrototypingSmartetlStackProps
  ) {
    super(scope, id, props);

    // Shared VPC for ECS and other services that need networking
    this.vpc = new Vpc(this, `${CDK_CONSTRUCT_NAME_PREFIX}SharedVpc`, {
      maxAzs: 2, // Use 2 AZs for high availability
      natGateways: 1, // Minimal NAT to reduce costs (~$45/month vs $90 for 2)
      createInternetGateway: true,
      // Disable auto-assignment of public IPs for security
      subnetConfiguration: [
        {
          name: "Public",
          subnetType: SubnetType.PUBLIC,
          cidrMask: 24,
          mapPublicIpOnLaunch: false, // Security: Disable auto-assignment of public IPs
        },
        {
          name: "Private",
          subnetType: SubnetType.PRIVATE_WITH_EGRESS,
          cidrMask: 24,
        },
      ],
    });

    // S3 Bucket for storing ETL Stuff
    this.etlBucket = new SecureBucket(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}ETLBucket`,
      props.stage,
      {
        cors: [
          {
            allowedMethods: [
              HttpMethods.GET,
              HttpMethods.PUT,
              HttpMethods.POST,
              HttpMethods.DELETE,
              HttpMethods.HEAD,
            ],
            allowedOrigins: ["*"],
            allowedHeaders: ["*"],
            exposedHeaders: ["ETag"],
            maxAge: 300, // 5 minutes cache for preflight requests
          },
        ],
      }
    );

    // Dynamo table to maintain status' of ETL Jobs
    this.etlStatusTable = new Table(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}EtlStatusTable`,
      {
        partitionKey: {
          name: "id",
          type: AttributeType.STRING,
        },
        sortKey: {
          name: "created",
          type: AttributeType.STRING,
        },
        billingMode: BillingMode.PAY_PER_REQUEST,
        removalPolicy:
          props.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      }
    );

    // Add Global Secondary Index for querying by owner and status
    this.etlStatusTable.addGlobalSecondaryIndex({
      indexName: "OwnerStatusIndex",
      partitionKey: {
        name: "owner",
        type: AttributeType.STRING,
      },
      sortKey: {
        name: "status",
        type: AttributeType.STRING,
      },
    });

    // DynamoDB table for Code Generation Jobs
    this.codeGenerationTable = new Table(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}CodeGenerationTable`,
      {
        partitionKey: {
          name: "job_id",
          type: AttributeType.STRING,
        },
        billingMode: BillingMode.PAY_PER_REQUEST,
        removalPolicy:
          props.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      }
    );

    // Add Global Secondary Index for querying by status and created_at
    this.codeGenerationTable.addGlobalSecondaryIndex({
      indexName: "StatusCreatedIndex",
      partitionKey: {
        name: "status",
        type: AttributeType.STRING,
      },
      sortKey: {
        name: "created_at",
        type: AttributeType.STRING,
      },
    });

    // DynamoDB table for Execution State (HTTP polling)
    this.executionStateTable = new Table(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}ExecutionStateTable`,
      {
        partitionKey: {
          name: "execution_id",
          type: AttributeType.STRING,
        },
        billingMode: BillingMode.PAY_PER_REQUEST,
        removalPolicy:
          props.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      }
    );

    // Add Global Secondary Index for querying by migration_id
    this.executionStateTable.addGlobalSecondaryIndex({
      indexName: "migration_id-index",
      partitionKey: {
        name: "migration_id",
        type: AttributeType.STRING,
      },
    });

    this.apiLambda = new PythonFunction(this, "MigrationsDataApiLambda", {
      entry: path.join(__dirname, "./lambdas/migrations"),
      index: "api/main.py",
      handler: "lambda_handler",
      timeout: Duration.seconds(2 * 60),
      memorySize: 2048,
      runtime: Runtime.PYTHON_3_11,
      environment: {
        MIGRATIONS_TABLE_NAME: this.etlStatusTable.tableName,
        MIGRATIONS_BUCKET: this.etlBucket.bucketName,
        FRONTEND_ORIGIN: props.stage === "dev" ? "http://localhost:5173" : "",
        USER_POOL_ID: props.userPool.userPoolId,
        CLIENT_ID: props.userPoolClient.userPoolClientId,
        REGION: Stack.of(this).region,
      },
      bundling: {
        assetExcludes: [".venv", "__pycache__", "*.pyc", ".git"],
      },
    });

    this.etlStatusTable.grantReadWriteData(this.apiLambda);
    this.etlBucket.grantReadWrite(this.apiLambda);

    // Stack outputs
    new CfnOutput(this, "EtlStatusTable", {
      value: this.etlStatusTable.tableName,
      description: "The name of the ETL status table",
    });

    new CfnOutput(this, "CodeGenerationTable", {
      value: this.codeGenerationTable.tableName,
      description: "The name of the code generation jobs table",
    });

    new CfnOutput(this, "EtlBucket", {
      value: this.etlBucket.bucketName,
      description: "The name of the ETL bucket",
    });

    new CfnOutput(this, "ExecutionStateTable", {
      value: this.executionStateTable.tableName,
      description: "The name of the execution state table",
    });
  }
}
