import * as cdk from "aws-cdk-lib";
import * as rds from "aws-cdk-lib/aws-rds";
import { StackProps, Stack, Duration } from "aws-cdk-lib";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import { Construct } from "constructs";
import { PythonFunction } from "@aws-cdk/aws-lambda-python-alpha";
import { ServicePrincipal } from "aws-cdk-lib/aws-iam";
import { SecureBucket } from "./constructs/secure-bucket";
import { Vpc, SubnetType } from "aws-cdk-lib/aws-ec2";
import { UserPool, UserPoolClient } from "aws-cdk-lib/aws-cognito";
import * as glue from "aws-cdk-lib/aws-glue";
import * as iam from "aws-cdk-lib/aws-iam";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as kms from "aws-cdk-lib/aws-kms";
import { Asset } from "aws-cdk-lib/aws-s3-assets";
import path = require("path");

export interface LoadStackProps extends StackProps {
  stage: string;
  etlBucket: SecureBucket;
  vpc: Vpc;
  userPool: UserPool;
  userPoolClient: UserPoolClient;
}

export class LoadStack extends cdk.Stack {
  public readonly loadLambda: PythonFunction;

  private createVpcEndpoints(vpc: Vpc): void {
    // Interface endpoints for AWS services with privateDnsEnabled set to false to avoid conflicts
    const interfaceServices = [
      {
        service: ec2.InterfaceVpcEndpointAwsService.GLUE,
        name: "GlueEndpoint",
      },
      {
        service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
        name: "SecretsManagerEndpoint",
      },
      {
        service: ec2.InterfaceVpcEndpointAwsService.CLOUDWATCH_LOGS,
        name: "CloudWatchLogsEndpoint",
      },
      { service: ec2.InterfaceVpcEndpointAwsService.RDS, name: "RdsEndpoint" },
    ];

    interfaceServices.forEach((serviceConfig) => {
      vpc.addInterfaceEndpoint(serviceConfig.name, {
        service: serviceConfig.service,
        privateDnsEnabled: false, // Disable private DNS to avoid conflicts
      });
    });

    // Gateway endpoint for S3
    vpc.addGatewayEndpoint("S3GatewayEndpoint", {
      service: ec2.GatewayVpcEndpointAwsService.S3,
    });
  }

  private addGluePermissions(
    glueRole: iam.Role,
    etlBucket: SecureBucket,
    cloudWatchLogsKey: kms.Key
  ): void {
    // S3 permissions for ETL bucket and Glue assets
    glueRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:ListBucket",
        ],
        resources: [
          etlBucket.bucketArn,
          etlBucket.arnForObjects("*"),
          `arn:aws:s3:::aws-glue-jdbc-drivers-${this.region}/*`,
          `arn:aws:s3:::aws-glue-jdbc-drivers-${this.region}`,
        ],
      })
    );

    // VPC and networking permissions
    glueRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "ec2:CreateNetworkInterface",
          "ec2:DescribeNetworkInterfaces",
          "ec2:DeleteNetworkInterface",
          "ec2:DescribeVpcs",
          "ec2:DescribeSubnets",
          "ec2:DescribeSecurityGroups",
        ],
        resources: ["*"],
      })
    );

    // CloudWatch Logs and KMS permissions
    glueRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "logs:AssociateKmsKey",
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
          "cloudwatch:PutMetricData",
          "cloudwatch:GetMetricData",
          "cloudwatch:GetMetricStatistics",
          "cloudwatch:ListMetrics",
        ],
        resources: [
          `arn:aws:logs:${this.region}:${this.account}:log-group:/aws-glue/jobs/*`,
          `arn:aws:logs:${this.region}:${this.account}:log-group:/aws-glue/jobs/*:*`,
          "*", // CloudWatch metrics require wildcard
        ],
      })
    );

    // Secrets Manager permissions
    glueRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "secretsmanager:GetSecretValue",
          "secretsmanager:DescribeSecret",
        ],
        resources: [
          `arn:aws:secretsmanager:${this.region}:${this.account}:secret:*`,
        ],
      })
    );

    // Glue Data Catalog permissions
    glueRole.addToPolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "glue:CreateConnection",
          "glue:UpdateConnection",
          "glue:GetConnection",
          "glue:DeleteConnection",
          "glue:CreateTable",
          "glue:UpdateTable",
          "glue:GetTable",
          "glue:GetTables",
        ],
        resources: [
          `arn:aws:glue:${this.region}:${this.account}:catalog`,
          `arn:aws:glue:${this.region}:${this.account}:database/*`,
          `arn:aws:glue:${this.region}:${this.account}:table/*`,
          `arn:aws:glue:${this.region}:${this.account}:connection/*`,
        ],
      })
    );
  }

  constructor(scope: Construct, id: string, props: LoadStackProps) {
    super(scope, id, props);

    // Create database secret and MariaDB instance
    const databaseSecret = new rds.DatabaseSecret(this, "DatabaseSecret", {
      username: "admin",
    });

    this.loadLambda = new PythonFunction(this, "LoadLambda", {
      entry: path.join(__dirname, "./lambdas/load-process"),
      index: "api/main.py",
      handler: "lambda_handler",
      timeout: Duration.seconds(15 * 60),
      memorySize: 2048,
      runtime: Runtime.PYTHON_3_11,
      environment: {
        STAGE: props.stage,
        ETL_BUCKET_NAME: props.etlBucket.bucketName,
        REGION: Stack.of(this).region,
        USER_POOL_ID: props.userPool.userPoolId,
        CLIENT_ID: props.userPoolClient.userPoolClientId,
        DATABASE_SECRET_ARN: databaseSecret.secretArn,
        DATABASE_NAME: "SmartetlProtoDatabase",
        DATABASE_CONNECTION_NAME: "mariadb-connection",
        GLUE_JOB_NAME: "s3-csv-processor-job",
      },
      bundling: {
        assetExcludes: [".venv", "__pycache__", "*.pyc", ".git"],
      },
    });

    this.loadLambda.addPermission("ApiGatewayInvoke", {
      principal: new ServicePrincipal("apigateway.amazonaws.com"),
      action: "lambda:InvokeFunction",
    });

    // Allow Lambda access to S3 bucket
    props.etlBucket.grantReadWrite(this.loadLambda);

    this.loadLambda.addToRolePolicy(
      new iam.PolicyStatement({
        effect: iam.Effect.ALLOW,
        actions: [
          "secretsmanager:CreateSecret",
          "secretsmanager:UpdateSecret",
          "secretsmanager:GetSecretValue",
          "secretsmanager:DescribeSecret",
          "glue:CreateConnection",
          "glue:UpdateConnection",
          "glue:GetConnection",
          "glue:DeleteConnection",
          "glue:StartCrawler",
          "glue:GetCrawler",
          "glue:GetCrawlerMetrics",
          "glue:GetCrawlers",
          "glue:CreateCrawler",
          "glue:UpdateCrawler",
          "glue:DeleteCrawler",
          "glue:StartJobRun",
          "glue:GetJobRun",
          "glue:GetJobRuns",
          "glue:BatchStopJobRun",
        ],
        resources: [
          `arn:aws:secretsmanager:${this.region}:${this.account}:secret:*`,
          `arn:aws:glue:${this.region}:${this.account}:catalog`,
          `arn:aws:glue:${this.region}:${this.account}:connection/*`,
          `arn:aws:glue:${this.region}:${this.account}:crawler/*`,
          `arn:aws:glue:${this.region}:${this.account}:job/*`,
        ],
      })
    );

    // Glue ETL Job Configurations
    // Add VPC Endpoints
    this.createVpcEndpoints(props.vpc);

    // Get private subnet
    const privateSubnets = props.vpc.selectSubnets({
      subnetType: SubnetType.PRIVATE_WITH_EGRESS,
    });

    if (privateSubnets.subnets.length === 0) {
      throw new Error("No private subnets found in the VPC");
    }

    const privateSubnet = privateSubnets.subnets[0];

    // Create KMS key for CloudWatch Logs
    const cloudWatchLogsKey = new kms.Key(this, "CloudWatchLogsKey", {
      description: "KMS key for CloudWatch Logs encryption",
      enableKeyRotation: true,
      alias: "alias/glue-cloudwatch-logs",
    });

    cloudWatchLogsKey.addToResourcePolicy(
      new iam.PolicyStatement({
        actions: [
          "kms:Encrypt*",
          "kms:Decrypt*",
          "kms:ReEncrypt*",
          "kms:GenerateDataKey*",
          "kms:Describe*",
        ],
        principals: [new iam.ServicePrincipal("logs.amazonaws.com")],
        resources: ["*"],
      })
    );

    // Create Glue security group
    const glueConnectionSecurityGroup = new ec2.SecurityGroup(
      this,
      "GlueConnectionSG",
      {
        vpc: props.vpc,
        description: "Security Group for Glue Connection",
        allowAllOutbound: true,
      }
    );

    glueConnectionSecurityGroup.addIngressRule(
      glueConnectionSecurityGroup,
      ec2.Port.allTraffic(),
      "Allow all traffic from self (required by AWS Glue)"
    );

    // Create Glue IAM role
    const glueRole = new iam.Role(this, "GlueRole", {
      assumedBy: new iam.ServicePrincipal("glue.amazonaws.com"),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          "service-role/AWSGlueServiceRole"
        ),
      ],
    });

    cloudWatchLogsKey.grantEncryptDecrypt(glueRole);

    // Add consolidated Glue role permissions
    this.addGluePermissions(glueRole, props.etlBucket, cloudWatchLogsKey);

    /* ----------------------------------------------------------------------------- 
        Uncomment out the following RDS database creation if you wish to use the sample MariaDB 
        integration for a load integration example 
    ----------------------------------------------------------------------------- */
    /*
    const database = new rds.DatabaseInstance(this, "MariaDBInstance", {
      engine: rds.DatabaseInstanceEngine.mariaDb({
        version: rds.MariaDbEngineVersion.VER_10_6,
      }),
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [glueConnectionSecurityGroup],
      databaseName: "SmartetlProtoDatabase",
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T3,
        ec2.InstanceSize.SMALL
      ),
      allocatedStorage: 20,
      storageType: rds.StorageType.GP2,
      storageEncrypted: true,
      credentials: rds.Credentials.fromSecret(databaseSecret),
      multiAz: false,
      autoMinorVersionUpgrade: true,
      publiclyAccessible: false,
      backupRetention: cdk.Duration.days(7),
      deleteAutomatedBackups: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });
    */

    databaseSecret.grantRead(glueRole);

    // Create Glue VPC Connection
    const glueVpcConnection = new glue.CfnConnection(
      this,
      "GlueVpcConnection",
      {
        catalogId: this.account,
        connectionInput: {
          name: "glue-vpc-connection",
          description: "VPC connection for Glue to access MariaDB",
          connectionType: "NETWORK",
          physicalConnectionRequirements: {
            availabilityZone: privateSubnet.availabilityZone,
            subnetId: privateSubnet.subnetId,
            securityGroupIdList: [glueConnectionSecurityGroup.securityGroupId],
          },
        },
      }
    );

    // Create Glue Security Configuration
    const securityConfig = new glue.CfnSecurityConfiguration(
      this,
      "GlueSecurityConfig",
      {
        name: "GlueSecurityConfig",
        encryptionConfiguration: {
          s3Encryptions: [{ s3EncryptionMode: "SSE-S3" }],
          cloudWatchEncryption: {
            cloudWatchEncryptionMode: "SSE-KMS",
            kmsKeyArn: cloudWatchLogsKey.keyArn,
          },
          jobBookmarksEncryption: {
            jobBookmarksEncryptionMode: "CSE-KMS",
            kmsKeyArn: cloudWatchLogsKey.keyArn,
          },
        },
      }
    );

    // Deploy Glue ETL script
    const etlScriptPath = path.join(
      __dirname,
      "./lambdas/load-process/s3-csv-processor-job.py"
    );
    const glueScriptAsset = new Asset(this, "GlueETLScriptAsset", {
      path: etlScriptPath,
    });

    glueScriptAsset.grantRead(glueRole);
    glueScriptAsset.bucket.grantRead(glueRole);

    // Create Glue ETL job
    const etlJob = new glue.CfnJob(this, "S3CsvProcessorJob", {
      name: "s3-csv-processor-job",
      role: glueRole.roleArn,
      glueVersion: "4.0",
      workerType: "G.1X",
      numberOfWorkers: 2,
      maxRetries: 3,
      timeout: 120,
      command: {
        name: "glueetl",
        pythonVersion: "3",
        scriptLocation: glueScriptAsset.s3ObjectUrl,
      },
      executionProperty: { maxConcurrentRuns: 1 },
      executionClass: "STANDARD",
      connections: {
        connections: ["glue-vpc-connection"],
      },
      defaultArguments: {
        "--job-language": "python",
        "--TempDir": `s3://${props.etlBucket.bucketName}/temp/`,
        "--enable-glue-datacatalog": "true",
        "--database_name": "smartetl-glue-database",
        "--target_db": "SmartetlProtoDatabase",
        "--secret_arn": databaseSecret.secretArn,
        "--enable-continuous-cloudwatch-log": "true",
        "--enable-continuous-log-filter": "true",
        "--enable-metrics": "true",
        "--job-bookmark-option": "job-bookmark-disable",
        "--csv_path": `s3://${props.etlBucket.bucketName}`,
        "--additional-python-modules": "mysql-connector-python==8.0.26,pymysql",
      },
      securityConfiguration: securityConfig.name,
    });

    etlJob.addDependency(securityConfig);

    // Stack Outputs
    const outputs = [
      { id: "S3BucketName", value: props.etlBucket.bucketName },
      { id: "S3CsvPath", value: `s3://${props.etlBucket.bucketName}` },
      { id: "GlueScriptLocation", value: glueScriptAsset.s3ObjectUrl },
      { id: "GlueJobName", value: etlJob.ref },
      // { id: "DatabaseEndpoint", value: database.dbInstanceEndpointAddress },
      // { id: "DatabasePort", value: database.dbInstanceEndpointPort },
      { id: "DatabaseSecretName", value: databaseSecret.secretName },
      { id: "DatabaseSecretArn", value: databaseSecret.secretArn },
      { id: "DatabaseName", value: "SmartetlProtoDatabase" },
      {
        id: "UploadCsvCommand",
        value: `aws s3 cp ./your-csv-file.csv s3://${props.etlBucket.bucketName}`,
      },
      {
        id: "RunJobCommand",
        value: `aws glue start-job-run --job-name ${etlJob.ref}`,
      },
    ];

    outputs.forEach((output) => {
      new cdk.CfnOutput(this, output.id, { value: output.value });
    });
  }
}
