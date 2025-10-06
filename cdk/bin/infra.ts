#!/usr/bin/env node

import { App, Aspects } from "aws-cdk-lib";
import { FrontendStack } from "../lib/frontend-stack";
import { SchemaDefinitionStack } from "../lib/schema-definition-stack";
import { SourceDataStack } from "../lib/source-data-stack";
import { FrontendWafStack } from "../lib/frontend-waf-stack";
import { AuthStack } from "../lib/auth-stack";
import { FrontendBuildStack } from "../lib/frontend-build-stack";
import { BaseStack } from "../lib/base-stack";
import { ApiStack } from "../lib/api-stack";
import { AwsPrototypingChecks } from "./pdk-nag";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";
import { MappingDataStack } from "../lib/mapping-stack";
import { CodeGenerationStack } from "../lib/code-generation-stack";
import { LoadStack } from "../lib/load-stack";
import { NagSuppressions } from "cdk-nag";

/**
 * Security Configuration
 *
 * IP address ranges allowed to access the application.
 * WARNING: The current configuration allows all IPs. In production, restrict to specific ranges.
 */
const ALLOWED_IP_V4_ADDRESS_RANGES: string[] = ["0.0.0.0/1", "128.0.0.0/1"]; // Effectively allows all IPv4
const ALLOWED_IP_V6_ADDRESS_RANGES: string[] = [
  "0000:0000:0000:0000:0000:0000:0000:0000/1",
  "8000:0000:0000:0000:0000:0000:0000:0000/1",
]; // Effectively allows all IPv6

const stage = process.env.CDK_STAGE || "dev";
const region = process.env.CDK_DEFAULT_REGION || "ap-southeast-2";
const app = new App();

const namePrefix = CDK_CONSTRUCT_NAME_PREFIX;

console.log(
  `Using stage: ${stage} (from env: ${process.env.CDK_STAGE}) region: ${process.env.CDK_DEFAULT_REGION}`
);

const frontendWafStack = new FrontendWafStack(
  app,
  `${namePrefix}FrontendWafStack`,
  {
    allowedIpV4AddressRanges: ALLOWED_IP_V4_ADDRESS_RANGES,
    allowedIpV6AddressRanges: ALLOWED_IP_V6_ADDRESS_RANGES,
    env: {
      region: "us-east-1", // CloudFront WAF must be in us-east-1
    },
  }
);

const authStack = new AuthStack(app, `${namePrefix}AuthStack`, {
  env: {
    region: region,
  },
});

const baseStack = new BaseStack(app, `${namePrefix}BaseStack`, {
  stage,
  userPool: authStack.secureControls.userPool,
  userPoolClient: authStack.secureControls.userPoolClient,
  env: {
    region: region,
  },
  description: "SmartETL Prototype Base Stack (uksb-g2y3lyca8e)",
});

const schemaDefinitionStack = new SchemaDefinitionStack(
  app,
  `${namePrefix}SchemaDefinitionStack`,
  {
    stage,
    userPoolId: authStack.userPoolId,
    userPoolClientId: authStack.userPoolClientId,
    identityPoolId: authStack.identityPoolId,
    env: {
      region: region,
    },
  }
);

const sourceDataStack = new SourceDataStack(
  app,
  `${CDK_CONSTRUCT_NAME_PREFIX}SourceDataStack`,
  {
    stage,
    userPool: authStack.secureControls.userPool,
    userPoolClient: authStack.secureControls.userPoolClient,
    schemaTable: schemaDefinitionStack.schemasTable,
    migrationTable: baseStack.etlStatusTable,
    etlBucket: baseStack.etlBucket,
    schemaBucket: schemaDefinitionStack.schemasBucket,
    env: {
      region: region,
    },
  }
);

const mappingsDataStack = new MappingDataStack(
  app,
  `${CDK_CONSTRUCT_NAME_PREFIX}MappingDataStack`,
  {
    stage,
    userPool: authStack.secureControls.userPool,
    userPoolClient: authStack.secureControls.userPoolClient,
    schemaTable: schemaDefinitionStack.schemasTable,
    schemaBucket: schemaDefinitionStack.schemasBucket,
    migrationTable: baseStack.etlStatusTable,
    etlBucket: baseStack.etlBucket,
    env: {
      region: region,
    },
  }
);

const codeGenerationStack = new CodeGenerationStack(
  app,
  `${CDK_CONSTRUCT_NAME_PREFIX}CodeGenerationStack`,
  {
    stage,
    etlStatusTable: baseStack.etlStatusTable,
    codeGenerationTable: baseStack.codeGenerationTable,
    executionStateTable: baseStack.executionStateTable,
    sourceDataTable: sourceDataStack.sourceDataTable,
    etlBucket: baseStack.etlBucket,
    schemaBucket: schemaDefinitionStack.schemasBucket,
    userPool: authStack.secureControls.userPool,
    userPoolClient: authStack.secureControls.userPoolClient,
    vpc: baseStack.vpc,
    env: {
      region: region,
    },
  }
);

const loadStack = new LoadStack(app, `${namePrefix}LoadStack`, {
  stage,
  etlBucket: baseStack.etlBucket,
  vpc: baseStack.vpc,
  userPool: authStack.secureControls.userPool,
  userPoolClient: authStack.secureControls.userPoolClient,
  env: {
    region: region,
  },
});

const apiStack = new ApiStack(app, `${namePrefix}ApiStack`, {
  userPool: authStack.secureControls.userPool,
  migrationsLambda: baseStack.apiLambda,
  sourceDataLambda: sourceDataStack.apiLambda,
  mappingsLambda: mappingsDataStack.apiLambda,
  schemaLambda: schemaDefinitionStack.schemaLambda,
  loadLambda: loadStack.loadLambda,
  codeGenerationLoadBalancer: codeGenerationStack.codeGenApiLoadBalancer,
  codeExecutionLoadBalancer: codeGenerationStack.codeExecApiLoadBalancer,
  env: {
    region: region,
  },
});

const frontendStack = new FrontendStack(app, `${namePrefix}FrontendStack`, {
  webAclId: frontendWafStack.webAclArn.value,
  crossRegionReferences: true,
  accessLogBucketName: authStack.accessLogBucket,
  env: {
    region: region,
  },
});

const frontendBuildStack = new FrontendBuildStack(
  app,
  `${namePrefix}FrontendBuildStack`,
  {
    userPoolId: authStack.userPoolId,
    userPoolClientId: authStack.userPoolClientId,
    identityPoolId: authStack.identityPoolId,
    cloudFrontWebDistribution: frontendStack.frontend.cloudFrontWebDistribution,
    frontendBucket: frontendStack.frontend.frontendBucket,
    backendApiEndpoint: apiStack.api.url,
    crossRegionReferences: true,
    env: {
      region: region,
    },
  }
);

// CDK auto-detects most dependencies from resource references
// Only explicit dependencies needed for cross-region or special cases
frontendStack.addDependency(frontendWafStack); // Cross-region WAF dependency

// Apply security best practices checks across all stacks
Aspects.of(app).add(new AwsPrototypingChecks({ verbose: true }));

// Add suppression to work around Glue SG requirements
NagSuppressions.addStackSuppressions(loadStack, [
  {
    id: "AwsPrototyping-EC2RestrictedCommonPorts",
    reason: "Security group is properly configured for our use case",
  },
]);
