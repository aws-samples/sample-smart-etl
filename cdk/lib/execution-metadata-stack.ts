import { RemovalPolicy, StackProps, Stack, CfnOutput } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Table, AttributeType, BillingMode } from "aws-cdk-lib/aws-dynamodb";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";

export interface ExecutionMetadataStackProps extends StackProps {
  stage: string;
}

export class ExecutionMetadataStack extends Stack {
  public readonly executionMetadataTable: Table;

  constructor(
    scope: Construct,
    id: string,
    props: ExecutionMetadataStackProps
  ) {
    super(scope, id, props);

    // DynamoDB table for ETL Execution Metadata - maps ETL files to source files
    this.executionMetadataTable = new Table(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}ExecutionMetadata`,
      {
        partitionKey: {
          name: "migration_id",
          type: AttributeType.STRING,
        },
        sortKey: {
          name: "etl_file_name",
          type: AttributeType.STRING,
        },
        billingMode: BillingMode.PAY_PER_REQUEST,
        removalPolicy:
          props.stage === "prod" ? RemovalPolicy.RETAIN : RemovalPolicy.DESTROY,
      }
    );

    // Global Secondary Index to query by source_file_id
    this.executionMetadataTable.addGlobalSecondaryIndex({
      indexName: "SourceFileIndex",
      partitionKey: {
        name: "source_file_id",
        type: AttributeType.STRING,
      },
      sortKey: {
        name: "created_at",
        type: AttributeType.STRING,
      },
    });

    // Global Secondary Index to query by target_table_name
    this.executionMetadataTable.addGlobalSecondaryIndex({
      indexName: "TargetTableIndex",
      partitionKey: {
        name: "target_table_name",
        type: AttributeType.STRING,
      },
      sortKey: {
        name: "migration_id",
        type: AttributeType.STRING,
      },
    });

    new CfnOutput(this, "ExecutionMetadataTable", {
      value: this.executionMetadataTable.tableName,
      description: "The name of the execution metadata table",
    });
  }
}
