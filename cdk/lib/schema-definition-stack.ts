import {
  RemovalPolicy,
  Duration,
  CfnOutput,
  StackProps,
  Stack,
} from "aws-cdk-lib";
import { RetentionDays } from "aws-cdk-lib/aws-logs";
import {
  DockerImageFunction,
  DockerImageCode,
  Architecture,
} from "aws-cdk-lib/aws-lambda";
import {
  RestApi,
  AuthorizationType,
  LambdaIntegration,
} from "aws-cdk-lib/aws-apigateway";
import {
  Table,
  BillingMode,
  AttributeType,
  TableEncryption,
} from "aws-cdk-lib/aws-dynamodb";
import { HttpMethods } from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import { SecureBucket } from "./constructs/secure-bucket";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";

export interface SchemaDefinitionStackProps extends StackProps {
  stage: string;
  userPoolId: string;
  userPoolClientId: string;
  identityPoolId: string;
}

export class SchemaDefinitionStack extends Stack {
  public readonly schemasTable: Table;
  public readonly schemasBucket: SecureBucket;
  public readonly schemaLambda: DockerImageFunction;

  constructor(scope: Construct, id: string, props: SchemaDefinitionStackProps) {
    super(scope, id, props);

    // DynamoDB Table for schema metadata
    this.schemasTable = new Table(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}SchemasTable`,
      {
        tableName: `${CDK_CONSTRUCT_NAME_PREFIX}SchemasTable-${props.stage}`,
        partitionKey: {
          name: "user_id",
          type: AttributeType.STRING,
        },
        sortKey: {
          name: "schema_id",
          type: AttributeType.STRING,
        },
        billingMode: BillingMode.PAY_PER_REQUEST,
        encryption: TableEncryption.AWS_MANAGED,
        pointInTimeRecovery: props.stage === "prod",
        removalPolicy:
          props.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      }
    );

    // S3 bucket for storing schema definition files.
    this.schemasBucket = new SecureBucket(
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
            ],
            allowedOrigins: ["*"],
            allowedHeaders: ["*"],
            exposedHeaders: ["ETag"],
          },
        ],
      }
    );

    // Docker-based Lambda function for Schema Definition API
    this.schemaLambda = new DockerImageFunction(this, `SchemaApiLambda`, {
      code: DockerImageCode.fromImageAsset("lib/lambdas/schema-definition", {
        target: "production",
        file: "Dockerfile",
      }),
      timeout: Duration.seconds(30),
      memorySize: 1024, // Increased for Docker container
      environment: {
        DYNAMODB_TABLE: this.schemasTable.tableName,
        S3_BUCKET: this.schemasBucket.bucketName,
        STAGE: props.stage,
        FRONTEND_URL: "", // Will be updated after deployment
        USER_POOL_ID: props.userPoolId,
        CLIENT_ID: props.userPoolClientId,
        REGION: this.region,
      },
      logRetention: RetentionDays.ONE_WEEK,
      architecture: Architecture.X86_64,
      // Set explicit physical name to allow cross-environment references
      // Make sure this matches exactly what's expected by other stacks
      functionName: `${CDK_CONSTRUCT_NAME_PREFIX}SchemaApiLambda-${props.stage}`,
    });

    this.schemasBucket.grantReadWrite(this.schemaLambda);
    this.schemasTable.grantReadWriteData(this.schemaLambda);

    new CfnOutput(this, "SchemasLambdaFunction", {
      value: this.schemaLambda.functionName,
      description: "Schema Definition Lambda Function Name",
      exportName: `${props.stage}-SchemaLambdaName`,
    });
  }
}
