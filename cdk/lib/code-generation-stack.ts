import { StackProps, Stack, Duration, RemovalPolicy } from "aws-cdk-lib";
import { Construct } from "constructs";
import {
  Vpc,
  SecurityGroup,
  Port,
  Peer,
  SubnetType,
} from "aws-cdk-lib/aws-ec2";
import {
  Cluster,
  FargateService,
  FargateTaskDefinition,
  ContainerImage,
  LogDriver,
  Protocol,
} from "aws-cdk-lib/aws-ecs";
import {
  PrivateDnsNamespace,
  DnsRecordType,
} from "aws-cdk-lib/aws-servicediscovery";
import { NetworkLoadBalancer } from "aws-cdk-lib/aws-elasticloadbalancingv2";
import { NetworkLoadBalancedFargateService } from "aws-cdk-lib/aws-ecs-patterns";
import { Role, ServicePrincipal, PolicyStatement } from "aws-cdk-lib/aws-iam";
import { LogGroup, RetentionDays } from "aws-cdk-lib/aws-logs";
import { UserPool, UserPoolClient } from "aws-cdk-lib/aws-cognito";
import { SecureBucket } from "./constructs/secure-bucket";
import { Table, AttributeType, BillingMode } from "aws-cdk-lib/aws-dynamodb";
import {
  CDK_CONSTRUCT_NAME_PREFIX,
  BEDROCK_MODEL_ID,
  BEDROCK_MAX_TOKENS,
  USE_LOCALSTACK,
  BEDROCK_CLIENT_REGION,
} from "../common/constants";
import path = require("path");
import { Platform } from "aws-cdk-lib/aws-ecr-assets";

export interface CodeGenerationStackProps extends StackProps {
  stage: string;
  etlStatusTable: Table;
  codeGenerationTable: Table;
  executionStateTable: Table;
  sourceDataTable: Table;
  etlBucket: SecureBucket;
  schemaBucket: SecureBucket;
  userPool: UserPool;
  userPoolClient: UserPoolClient;
  vpc: Vpc;
}

export class CodeGenerationStack extends Stack {
  public readonly codeGenApiService: FargateService;
  public readonly orchestratorService: FargateService;
  public readonly codeExecApiService: FargateService;
  public readonly executorService: FargateService;
  public readonly aiAssistantService: FargateService;
  public readonly codeGenApiLoadBalancer: NetworkLoadBalancer;
  public readonly codeExecApiLoadBalancer: NetworkLoadBalancer;
  public readonly cluster: Cluster;
  public readonly executionStateTable: Table;
  public readonly executionMetadataTable: Table;
  public readonly executionTaskDefinition: FargateTaskDefinition;

  constructor(scope: Construct, id: string, props: CodeGenerationStackProps) {
    super(scope, id, props);

    const vpc = props.vpc;

    // Create service discovery namespace for internal communication
    const namespace = new PrivateDnsNamespace(this, "CodeGenNamespace", {
      name: "codegen.local",
      vpc,
    });

    // Create ECS Cluster with service discovery
    this.cluster = new Cluster(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}CodeGenCluster`,
      {
        vpc,
        clusterName: `${CDK_CONSTRUCT_NAME_PREFIX}CodeGenCluster`,
      }
    );

    // Create security groups
    const apiSecurityGroup = new SecurityGroup(this, "ApiSecurityGroup", {
      vpc,
      description: "Security group for Code Generation API service",
    });

    const orchestratorSecurityGroup = new SecurityGroup(
      this,
      "OrchestratorSecurityGroup",
      {
        vpc,
        description: "Security group for Code Generation Orchestrator service",
      }
    );

    // Create security group for Code Generation NLB (restrict to VPC only)
    const codeGenNlbSecurityGroup = new SecurityGroup(
      this,
      "CodeGenNlbSecurityGroup",
      {
        vpc,
        description: "Security group for Code Generation Network Load Balancer",
      }
    );

    // Create security group for Code Execution NLB (restrict to VPC only)
    const codeExecNlbSecurityGroup = new SecurityGroup(
      this,
      "CodeExecNlbSecurityGroup",
      {
        vpc,
        description: "Security group for Code Execution Network Load Balancer",
      }
    );

    const nlbSecurityGroup = new SecurityGroup(this, "NlbSecurityGroup", {
      vpc,
      description: "Security group for Network Load Balancer",
    });

    // Allow NLB security groups to receive traffic from VPC on container ports (for health checks)
    codeGenNlbSecurityGroup.addIngressRule(
      Peer.ipv4(vpc.vpcCidrBlock),
      Port.tcp(8006),
      "Allow TCP traffic from VPC to Code Generation API container port"
    );

    codeExecNlbSecurityGroup.addIngressRule(
      Peer.ipv4(vpc.vpcCidrBlock),
      Port.tcp(8007),
      "Allow TCP traffic from VPC to Code Execution API container port"
    );

    // Allow NLB to receive traffic from VPC only (for API Gateway VPC Link)
    nlbSecurityGroup.addIngressRule(
      Peer.ipv4(vpc.vpcCidrBlock),
      Port.tcp(80),
      "Allow TCP traffic from VPC (API Gateway VPC Link)"
    );

    // Allow API service to communicate with orchestrator (internal only)
    orchestratorSecurityGroup.addIngressRule(
      codeGenNlbSecurityGroup,
      Port.tcp(8010),
      "Allow Code Generation API service to communicate with orchestrator"
    );

    // Allow NLB to communicate with API service
    apiSecurityGroup.addIngressRule(
      nlbSecurityGroup,
      Port.tcp(8006),
      "Allow NLB to communicate with API service"
    );

    // Allow API and orchestrator services outbound internet access for Bedrock/AWS APIs
    apiSecurityGroup.addEgressRule(
      Peer.anyIpv4(),
      Port.tcp(443),
      "Allow HTTPS outbound for AWS APIs"
    );

    orchestratorSecurityGroup.addEgressRule(
      Peer.anyIpv4(),
      Port.tcp(443),
      "Allow HTTPS outbound for AWS APIs"
    );

    // Create IAM role for ECS tasks
    const taskRole = new Role(this, "CodeGenTaskRole", {
      assumedBy: new ServicePrincipal("ecs-tasks.amazonaws.com"),
    });

    // Add permissions for DynamoDB and S3 (ExecutionMetadata table permissions added later)
    taskRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ],
        resources: [
          props.etlStatusTable.tableArn,
          `${props.etlStatusTable.tableArn}/*`, // For GSI access
          props.codeGenerationTable.tableArn,
          `${props.codeGenerationTable.tableArn}/*`, // For GSI access
        ],
      })
    );

    props.etlBucket.grantReadWrite(taskRole);
    props.schemaBucket.grantReadWrite(taskRole);
    props.sourceDataTable.grantReadData(taskRole);

    // Add permissions for Bedrock (for Strands model)
    taskRole.addToPolicy(
      new PolicyStatement({
        actions: ["bedrock:*"],
        resources: ["*"],
      })
    );

    // Create log groups
    const apiLogGroup = new LogGroup(this, "ApiLogGroup", {
      retention: RetentionDays.ONE_WEEK,
    });

    const orchestratorLogGroup = new LogGroup(this, "OrchestratorLogGroup", {
      retention: RetentionDays.ONE_WEEK,
    });

    const executionLogGroup = new LogGroup(this, "ExecutionLogGroup", {
      retention: RetentionDays.ONE_WEEK,
    });

    // Use execution state table from base stack
    this.executionStateTable = props.executionStateTable;

    // Create execution metadata table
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

    // Create separate IAM role for execution tasks
    const executionTaskRole = new Role(this, "ExecutionTaskRole", {
      assumedBy: new ServicePrincipal("ecs-tasks.amazonaws.com"),
    });

    // Add permissions for execution state table AND code generation table (needed for cross-service access)
    executionTaskRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ],
        resources: [
          this.executionStateTable.tableArn,
          `${this.executionStateTable.tableArn}/*`,
          props.etlStatusTable.tableArn,
          `${props.etlStatusTable.tableArn}/*`,
        ],
      })
    );

    // Add explicit permissions for code generation table access (CRITICAL FIX)
    executionTaskRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
          "dynamodb:BatchGetItem",
          "dynamodb:BatchWriteItem",
        ],
        resources: [
          props.codeGenerationTable.tableArn,
          `${props.codeGenerationTable.tableArn}/*`, // For GSI access
          props.codeGenerationTable.tableArn + "/index/*", // Explicit index access
        ],
      })
    );

    // Also grant using CDK method as backup
    props.codeGenerationTable.grantReadWriteData(executionTaskRole);

    // Grant access to source data table for processed file path lookup
    props.sourceDataTable.grantReadData(executionTaskRole);

    // Grant S3 access for execution tasks
    props.etlBucket.grantReadWrite(executionTaskRole);
    props.schemaBucket.grantRead(executionTaskRole);

    // Add ECS permissions for task orchestration
    executionTaskRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "ecs:RunTask",
          "ecs:DescribeTasks",
          "ecs:StopTask",
          "ecs:TagResource",
        ],
        resources: ["*"],
      })
    );

    // Create Fargate task definition for one-shot execution tasks
    this.executionTaskDefinition = new FargateTaskDefinition(
      this,
      "ExecutionTaskDefinition",
      {
        memoryLimitMiB: parseInt(process.env.DEFAULT_MEMORY_LIMIT_MB || "512"),
        cpu: parseInt(process.env.DEFAULT_CPU_CORES || "256"),
        taskRole: executionTaskRole,
      }
    );

    // Add execution container (uses executor Dockerfile for one-shot tasks)
    const executionContainer = this.executionTaskDefinition.addContainer(
      "ExecutionContainer",
      {
        image: ContainerImage.fromAsset(
          path.join(__dirname, "docker/code-execution"),
          {
            file: "executor/Dockerfile",
            platform: Platform.LINUX_AMD64,
          }
        ),
        logging: LogDriver.awsLogs({
          streamPrefix: "code-execution",
          logGroup: executionLogGroup,
        }),
        environment: {
          S3_BUCKET: props.etlBucket.bucketName,
          CODE_GEN_BUCKET: props.etlBucket.bucketName,
          SCHEMA_BUCKET: props.schemaBucket.bucketName,
          EXECUTION_STATE_TABLE: this.executionStateTable.tableName,
          EXECUTION_TABLE: this.executionStateTable.tableName,
          REGION: Stack.of(this).region,
          AWS_DEFAULT_REGION: Stack.of(this).region,
          ENVIRONMENT: "production",
          EXECUTOR_PORT: "8011",
          MAX_EXECUTION_TIME: "1800",
          DEFAULT_MEMORY_LIMIT_MB: "2048",
          USE_LOCALSTACK: USE_LOCALSTACK,
        },
      }
    );

    // Create task definitions
    const apiTaskDefinition = new FargateTaskDefinition(
      this,
      "ApiTaskDefinition",
      {
        memoryLimitMiB: parseInt(process.env.DEFAULT_MEMORY_LIMIT_MB || "512"),
        cpu: parseInt(process.env.DEFAULT_CPU_CORES || "256"),
        taskRole,
      }
    );

    const orchestratorTaskDefinition = new FargateTaskDefinition(
      this,
      "OrchestratorTaskDefinition",
      {
        memoryLimitMiB: parseInt(process.env.DEFAULT_MEMORY_LIMIT_MB || "512"),
        cpu: parseInt(process.env.DEFAULT_CPU_CORES || "256"),
        taskRole,
      }
    );

    // Add containers to task definitions
    const apiContainer = apiTaskDefinition.addContainer("ApiContainer", {
      image: ContainerImage.fromAsset(
        path.join(__dirname, "docker/code-generation"),
        {
          file: "api/Dockerfile",
          platform: Platform.LINUX_AMD64,
        }
      ),
      logging: LogDriver.awsLogs({
        streamPrefix: "code-gen-api",
        logGroup: apiLogGroup,
      }),
      environment: {
        S3_BUCKET: props.etlBucket.bucketName,
        SCHEMA_BUCKET: props.schemaBucket.bucketName,
        DYNAMODB_TABLE: props.codeGenerationTable.tableName,
        DYNAMODB_MIGRATIONS_TABLE: props.etlStatusTable.tableName,
        EXECUTION_METADATA_TABLE: this.executionMetadataTable.tableName,
        SOURCE_DATA_TABLE: props.sourceDataTable.tableName,
        STRANDS_MODEL_ID: BEDROCK_MODEL_ID,
        STRANDS_REGION: BEDROCK_CLIENT_REGION,
        STRANDS_MAX_TOKENS: BEDROCK_MAX_TOKENS,
        API_PORT: "8006",
        ORCHESTRATOR_PORT: "8010",
        STAGE: props.stage,
        FRONTEND_ORIGIN: props.stage === "dev" ? "http://localhost:5173" : "",
        USER_POOL_ID: props.userPool.userPoolId,
        CLIENT_ID: props.userPoolClient.userPoolClientId,
        REGION: Stack.of(this).region,
        AWS_DEFAULT_REGION: Stack.of(this).region,
        USE_LOCALSTACK: USE_LOCALSTACK,
      },
    });

    apiContainer.addPortMappings({
      containerPort: 8006,
      protocol: Protocol.TCP,
    });

    const orchestratorContainer = orchestratorTaskDefinition.addContainer(
      "OrchestratorContainer",
      {
        image: ContainerImage.fromAsset(
          path.join(__dirname, "docker/code-generation"),
          {
            file: "orchestrator/Dockerfile",
            platform: Platform.LINUX_AMD64,
          }
        ),
        logging: LogDriver.awsLogs({
          streamPrefix: "code-gen-orchestrator",
          logGroup: orchestratorLogGroup,
        }),
        environment: {
          S3_BUCKET: props.etlBucket.bucketName,
          SCHEMA_BUCKET: props.schemaBucket.bucketName,
          DYNAMODB_TABLE: props.codeGenerationTable.tableName,
          DYNAMODB_MIGRATIONS_TABLE: props.etlStatusTable.tableName,
          EXECUTION_METADATA_TABLE: this.executionMetadataTable.tableName,
          SOURCE_DATA_TABLE: props.sourceDataTable.tableName,
          STRANDS_MODEL_ID: BEDROCK_MODEL_ID,
          STRANDS_REGION: BEDROCK_CLIENT_REGION,
          STRANDS_MAX_TOKENS: BEDROCK_MAX_TOKENS,
          ORCHESTRATOR_PORT: "8010",
          STAGE: props.stage,
          REGION: Stack.of(this).region,
          AWS_DEFAULT_REGION: Stack.of(this).region,
          USE_LOCALSTACK: USE_LOCALSTACK,
        },
        healthCheck: {
          command: [
            "CMD-SHELL",
            "curl -f http://localhost:8010/health || exit 1",
          ],
          interval: Duration.seconds(30),
          timeout: Duration.seconds(10),
          retries: 3,
          startPeriod: Duration.seconds(60),
        },
      }
    );

    orchestratorContainer.addPortMappings({
      containerPort: 8010,
      protocol: Protocol.TCP,
    });

    // Create Network Load Balanced Fargate Service for Code Generation API
    const codeGenApiLoadBalancedService = new NetworkLoadBalancedFargateService(
      this,
      "CodeGenApiService",
      {
        cluster: this.cluster,
        taskDefinition: apiTaskDefinition,
        desiredCount: 1,
        listenerPort: 80,
        publicLoadBalancer: false, // Internal NLB since we'll access via API Gateway VPC Link
        serviceName: `${CDK_CONSTRUCT_NAME_PREFIX}CodeGenApi`,
        assignPublicIp: false, // Security: No public IP, use NAT gateway for internet access
        taskSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
        healthCheckGracePeriod: Duration.seconds(60),
        securityGroups: [codeGenNlbSecurityGroup], // Use custom security group to prevent 0.0.0.0/0 rules
      }
    );

    // Configure TCP health check for the Code Generation API target group
    codeGenApiLoadBalancedService.targetGroup.configureHealthCheck({
      port: "traffic-port", // Use the same port as the target group traffic
      interval: Duration.seconds(30),
      healthyThresholdCount: 2,
      unhealthyThresholdCount: 3,
      timeout: Duration.seconds(10),
    });

    // Get references to the NLB and service
    this.codeGenApiLoadBalancer = codeGenApiLoadBalancedService.loadBalancer;
    this.codeGenApiService = codeGenApiLoadBalancedService.service;

    // Create Fargate service for Orchestrator with service discovery
    this.orchestratorService = new FargateService(this, "OrchestratorService", {
      cluster: this.cluster,
      taskDefinition: orchestratorTaskDefinition,
      desiredCount: 1,
      securityGroups: [orchestratorSecurityGroup],
      assignPublicIp: false, // Security: No public IP, use NAT gateway for internet access
      vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
      serviceName: `${CDK_CONSTRUCT_NAME_PREFIX}CodeGenOrchestrator`,
      cloudMapOptions: {
        name: "orchestrator",
        cloudMapNamespace: namespace,
        dnsRecordType: DnsRecordType.A,
      },
    });

    // Update API container environment with orchestrator service discovery endpoint
    apiContainer.addEnvironment(
      "ORCHESTRATOR_ENDPOINT",
      "http://orchestrator.codegen.local:8010"
    );

    // ======= CODE EXECUTION SERVICES =======

    // Create additional security groups for code execution services
    const codeExecApiSecurityGroup = new SecurityGroup(
      this,
      "CodeExecApiSecurityGroup",
      {
        vpc,
        description: "Security group for Code Execution API service",
      }
    );

    const executorSecurityGroup = new SecurityGroup(
      this,
      "ExecutorSecurityGroup",
      {
        vpc,
        description: "Security group for Pandas Executor service",
      }
    );

    const aiAssistantSecurityGroup = new SecurityGroup(
      this,
      "AiAssistantSecurityGroup",
      {
        vpc,
        description: "Security group for AI Assistant service",
      }
    );

    // Allow Code Execution API to communicate with Executor and AI Assistant
    executorSecurityGroup.addIngressRule(
      codeExecNlbSecurityGroup,
      Port.tcp(8011),
      "Allow Code Execution API to communicate with Executor"
    );

    aiAssistantSecurityGroup.addIngressRule(
      executorSecurityGroup,
      Port.tcp(8012),
      "Allow Executor to communicate with AI Assistant"
    );

    // Allow NLB to communicate with Code Execution API
    codeExecApiSecurityGroup.addIngressRule(
      codeExecNlbSecurityGroup,
      Port.tcp(8007),
      "Allow NLB to communicate with Code Execution API"
    );

    // Allow outbound internet access for AWS APIs and Bedrock
    [
      codeExecApiSecurityGroup,
      executorSecurityGroup,
      aiAssistantSecurityGroup,
    ].forEach((sg) => {
      sg.addEgressRule(
        Peer.anyIpv4(),
        Port.tcp(443),
        "Allow HTTPS outbound for AWS APIs"
      );
    });

    // Add permissions for execution metadata table to execution task role
    executionTaskRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ],
        resources: [
          this.executionMetadataTable.tableArn,
          `${this.executionMetadataTable.tableArn}/*`,
        ],
      })
    );

    // Grant execution metadata table access to execution task role
    this.executionMetadataTable.grantReadWriteData(executionTaskRole);

    // Create additional log groups for code execution services (CDK auto-generates unique names)
    const codeExecApiLogGroup = new LogGroup(this, "CodeExecApiLogGroup", {
      retention: RetentionDays.ONE_WEEK,
    });

    const executorLogGroup = new LogGroup(this, "ExecutorLogGroup", {
      retention: RetentionDays.ONE_WEEK,
    });

    const aiAssistantLogGroup = new LogGroup(this, "AiAssistantLogGroup", {
      retention: RetentionDays.ONE_WEEK,
    });

    // Create task definitions for code execution services
    const codeExecApiTaskDefinition = new FargateTaskDefinition(
      this,
      "CodeExecApiTaskDefinition",
      {
        memoryLimitMiB: parseInt(process.env.DEFAULT_MEMORY_LIMIT_MB || "512"),
        cpu: parseInt(process.env.DEFAULT_CPU_CORES || "256"),
        taskRole: executionTaskRole,
      }
    );

    const executorTaskDefinition = new FargateTaskDefinition(
      this,
      "ExecutorTaskDefinition",
      {
        memoryLimitMiB: parseInt(process.env.DEFAULT_MEMORY_LIMIT_MB || "512"),
        cpu: parseInt(process.env.DEFAULT_CPU_CORES || "256"),
        taskRole: executionTaskRole,
      }
    );

    const aiAssistantTaskDefinition = new FargateTaskDefinition(
      this,
      "AiAssistantTaskDefinition",
      {
        memoryLimitMiB: parseInt(process.env.DEFAULT_MEMORY_LIMIT_MB || "512"),
        cpu: parseInt(process.env.DEFAULT_CPU_CORES || "256"),
        taskRole: executionTaskRole,
      }
    );

    // Add containers for code execution services
    const codeExecApiContainer = codeExecApiTaskDefinition.addContainer(
      "CodeExecApiContainer",
      {
        image: ContainerImage.fromAsset(
          path.join(__dirname, "docker/code-execution"),
          {
            file: "api/Dockerfile",
            platform: Platform.LINUX_AMD64,
          }
        ),
        logging: LogDriver.awsLogs({
          streamPrefix: "code-exec-api",
          logGroup: codeExecApiLogGroup,
        }),
        environment: {
          S3_BUCKET: props.etlBucket.bucketName,
          CODE_GEN_BUCKET: props.etlBucket.bucketName,
          EXECUTION_TABLE: this.executionStateTable.tableName,
          CODE_GEN_TABLE: props.codeGenerationTable.tableName,
          EXECUTION_METADATA_TABLE: this.executionMetadataTable.tableName,
          SOURCE_DATA_TABLE: props.sourceDataTable.tableName,
          API_PORT: "8007",
          EXECUTOR_PORT: "8011",
          AI_ASSISTANT_PORT: "8012",
          MAX_EXECUTION_TIME: "1800",
          DEFAULT_MEMORY_LIMIT_MB: "4096",
          REGION: Stack.of(this).region,
          AWS_DEFAULT_REGION: Stack.of(this).region,
          STAGE: props.stage,
          USE_LOCALSTACK: USE_LOCALSTACK,
        },
      }
    );

    codeExecApiContainer.addPortMappings({
      containerPort: 8007,
      protocol: Protocol.TCP,
    });

    const executorContainer = executorTaskDefinition.addContainer(
      "ExecutorContainer",
      {
        image: ContainerImage.fromAsset(
          path.join(__dirname, "docker/code-execution"),
          {
            file: "executor/Dockerfile",
            platform: Platform.LINUX_AMD64,
          }
        ),
        logging: LogDriver.awsLogs({
          streamPrefix: "executor",
          logGroup: executorLogGroup,
        }),
        environment: {
          S3_BUCKET: props.etlBucket.bucketName,
          CODE_GEN_BUCKET: props.etlBucket.bucketName,
          EXECUTION_TABLE: this.executionStateTable.tableName,
          EXECUTOR_PORT: "8011",
          MAX_MEMORY_MB: "8192",
          MAX_EXECUTION_TIME: "1800",
          TEMP_DIR: "/tmp/executions",
          REGION: Stack.of(this).region,
          AWS_DEFAULT_REGION: Stack.of(this).region,
          USE_LOCALSTACK: USE_LOCALSTACK,
          EXECUTION_API_ENDPOINT:
            "http://code-execution-api.codegen.local:8007",
          AI_ASSISTANT_ENDPOINT: "http://ai-assistant.codegen.local:8012",
        },
        healthCheck: {
          command: [
            "CMD-SHELL",
            "curl -f http://localhost:8011/health || exit 1",
          ],
          interval: Duration.seconds(30),
          timeout: Duration.seconds(10),
          retries: 3,
          startPeriod: Duration.seconds(60),
        },
      }
    );

    executorContainer.addPortMappings({
      containerPort: 8011,
      protocol: Protocol.TCP,
    });

    const aiAssistantContainer = aiAssistantTaskDefinition.addContainer(
      "AiAssistantContainer",
      {
        image: ContainerImage.fromAsset(
          path.join(__dirname, "docker/code-execution"),
          {
            file: "ai-assistant/Dockerfile",
            platform: Platform.LINUX_AMD64,
          }
        ),
        logging: LogDriver.awsLogs({
          streamPrefix: "ai-assistant",
          logGroup: aiAssistantLogGroup,
        }),
        environment: {
          EXECUTION_TABLE: this.executionStateTable.tableName,
          STRANDS_MODEL_ID: BEDROCK_MODEL_ID,
          STRANDS_REGION: BEDROCK_CLIENT_REGION,
          STRANDS_MAX_TOKENS: BEDROCK_MAX_TOKENS,
          AI_ASSISTANT_PORT: "8012",
          REGION: Stack.of(this).region,
          AWS_DEFAULT_REGION: Stack.of(this).region,
          USE_LOCALSTACK: USE_LOCALSTACK,
        },
        healthCheck: {
          command: [
            "CMD-SHELL",
            "curl -f http://localhost:8012/health || exit 1",
          ],
          interval: Duration.seconds(30),
          timeout: Duration.seconds(10),
          retries: 3,
          startPeriod: Duration.seconds(60),
        },
      }
    );

    aiAssistantContainer.addPortMappings({
      containerPort: 8012,
      protocol: Protocol.TCP,
    });

    // Create Network Load Balanced Fargate Service for Code Execution API
    const codeExecApiLoadBalancedService =
      new NetworkLoadBalancedFargateService(this, "CodeExecApiService", {
        cluster: this.cluster,
        taskDefinition: codeExecApiTaskDefinition,
        desiredCount: 1,
        listenerPort: 80,
        publicLoadBalancer: false, // Internal NLB since we'll access via API Gateway VPC Link
        serviceName: `${CDK_CONSTRUCT_NAME_PREFIX}CodeExecApi`,
        assignPublicIp: false, // Security: No public IP, use NAT gateway for internet access
        taskSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
        healthCheckGracePeriod: Duration.seconds(60),
        securityGroups: [codeExecNlbSecurityGroup], // Use custom security group to prevent 0.0.0.0/0 rules
      });

    // Configure TCP health check for the Code Execution API target group
    codeExecApiLoadBalancedService.targetGroup.configureHealthCheck({
      port: "traffic-port", // Use the same port as the target group traffic
      interval: Duration.seconds(30),
      healthyThresholdCount: 2,
      unhealthyThresholdCount: 3,
      timeout: Duration.seconds(10),
    });

    // Get references to the NLB and service
    this.codeExecApiLoadBalancer = codeExecApiLoadBalancedService.loadBalancer;
    this.codeExecApiService = codeExecApiLoadBalancedService.service;

    // Create individual Fargate services for executor and AI assistant
    this.executorService = new FargateService(this, "ExecutorService", {
      cluster: this.cluster,
      taskDefinition: executorTaskDefinition,
      desiredCount: 1,
      securityGroups: [executorSecurityGroup],
      assignPublicIp: false,
      vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
      serviceName: `${CDK_CONSTRUCT_NAME_PREFIX}Executor`,
      cloudMapOptions: {
        name: "executor",
        cloudMapNamespace: namespace,
        dnsRecordType: DnsRecordType.A,
      },
    });

    this.aiAssistantService = new FargateService(this, "AiAssistantService", {
      cluster: this.cluster,
      taskDefinition: aiAssistantTaskDefinition,
      desiredCount: 1,
      securityGroups: [aiAssistantSecurityGroup],
      assignPublicIp: false,
      vpcSubnets: { subnetType: SubnetType.PRIVATE_WITH_EGRESS },
      serviceName: `${CDK_CONSTRUCT_NAME_PREFIX}AiAssistant`,
      cloudMapOptions: {
        name: "ai-assistant",
        cloudMapNamespace: namespace,
        dnsRecordType: DnsRecordType.A,
      },
    });

    // Update Code Execution API container with service discovery endpoints
    codeExecApiContainer.addEnvironment(
      "EXECUTOR_ENDPOINT",
      "http://executor.codegen.local:8011"
    );
    codeExecApiContainer.addEnvironment(
      "AI_ASSISTANT_ENDPOINT",
      "http://ai-assistant.codegen.local:8012"
    );

    // Add ExecutionMetadata table permissions to taskRole (after table creation)
    taskRole.addToPolicy(
      new PolicyStatement({
        actions: [
          "dynamodb:GetItem",
          "dynamodb:PutItem",
          "dynamodb:UpdateItem",
          "dynamodb:DeleteItem",
          "dynamodb:Query",
          "dynamodb:Scan",
        ],
        resources: [
          this.executionMetadataTable.tableArn,
          `${this.executionMetadataTable.tableArn}/*`, // For GSI access
        ],
      })
    );
  }
}
