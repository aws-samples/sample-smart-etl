import { Stack, StackProps, DockerImage } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Distribution } from "aws-cdk-lib/aws-cloudfront";
import { Bucket } from "aws-cdk-lib/aws-s3";
//import { BucketDeployment, Source } from "aws-cdk-lib/aws-s3-deployment";
import { NodejsBuild } from "deploy-time-build";
import * as path from "node:path";

export interface BuildStackProps extends StackProps {
  userPoolId: string;
  userPoolClientId: string;
  identityPoolId: string;
  cloudFrontWebDistribution: Distribution;
  frontendBucket: Bucket;
  backendApiEndpoint: string;
}

export class FrontendBuildStack extends Stack {
  constructor(scope: Construct, id: string, props: BuildStackProps) {
    super(scope, id, props);

    const buildEnvProps = {
      VITE_APP_API_ENDPOINT: props.backendApiEndpoint,
      VITE_APP_CODE_GEN_ENDPOINT: props.backendApiEndpoint + "/code-generation",
      VITE_APP_USER_POOL_ID: props.userPoolId || "",
      VITE_APP_USER_POOL_CLIENT_ID: props.userPoolClientId || "",
      VITE_APP_IDENTITY_POOL_ID: props.identityPoolId || "",
      VITE_APP_REGION: props.env?.region || "ap-southeast-2",
      VITE_APP_BYPASS_AUTH: "false", // Explicitly disable auth bypass in production
    };

    // Deploy the React build to S3 with environment variables
    /*new BucketDeployment(this, "ReactBuild", {
      sources: [
        Source.asset(path.join(__dirname, "../../website"), {
          bundling: {
            image: DockerImage.fromRegistry("node:20"),
            environment: buildEnvProps,
            command: [
              "bash",
              "-c",
              [
                // Create .env file with environment variables from Docker env
                'echo "VITE_APP_API_ENDPOINT=$VITE_APP_API_ENDPOINT" > .env',
                'echo "VITE_APP_USER_POOL_ID=$VITE_APP_USER_POOL_ID" >> .env',
                'echo "VITE_APP_USER_POOL_CLIENT_ID=$VITE_APP_USER_POOL_CLIENT_ID" >> .env',
                'echo "VITE_APP_IDENTITY_POOL_ID=$VITE_APP_IDENTITY_POOL_ID" >> .env',
                'echo "VITE_APP_REGION=$VITE_APP_REGION" >> .env',
                'echo "VITE_APP_BYPASS_AUTH=$VITE_APP_BYPASS_AUTH" >> .env',
                // Install dependencies and build
                "npm ci",
                "npm run build",
                // Copy dist contents to output
                "cp -R dist/* /asset-output/",
              ].join(" && "),
            ],
            user: "root",
          },
        }),
      ],
      destinationBucket: props.frontendBucket,
      distribution: props.cloudFrontWebDistribution,
      distributionPaths: ["/*"],
    });*/

    new NodejsBuild(this, "ReactBuild", {
      assets: [
        {
          path: path.join(__dirname, "../../website"),
          exclude: ["dist", ".env.*"],
          commands: ["npm ci"],
        },
      ],
      buildCommands: ["npm run build"],
      buildEnvironment: buildEnvProps,
      destinationBucket: props.frontendBucket,
      distribution: props.cloudFrontWebDistribution,
      excludeCommonFiles: true,
      outputSourceDirectory: "dist",
      outputEnvFile: true,
      nodejsVersion: 20,
    });
  }
}
