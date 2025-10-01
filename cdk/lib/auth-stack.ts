/**
 * Authentication Stack
 *
 * This stack sets up the authentication infrastructure using Amazon Cognito,
 * including User Pool, Identity Pool, and access log configuration.
 */
import { CfnOutput, Stack, StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { SecureControls } from "./constructs/secure-controls";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";

/**
 * Properties for the Authentication Stack
 * Currently requires only the standard stack properties
 */
export interface AuthStackProps extends StackProps {}

export class AuthStack extends Stack {
  /**
   * The ID of the Cognito User Pool used for user authentication
   */
  public readonly userPoolId: string;

  /**
   * The ID of the Cognito User Pool Client used by application to interact with the User Pool
   */
  public readonly userPoolClientId: string;

  /**
   * The ID of the Cognito Identity Pool used for federated identities
   */
  public readonly identityPoolId: string;

  /**
   * The name of the S3 bucket used for access logs
   */
  public readonly accessLogBucket: string;

  /**
   * Security Control constructs
   */
  public readonly secureControls: SecureControls;

  constructor(scope: Construct, id: string, props?: AuthStackProps) {
    super(scope, id, props);

    // Create security controls including Cognito resources and access log bucket
    this.secureControls = new SecureControls(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}`
    );

    // Store references to created resources for use in other stacks
    this.userPoolId = this.secureControls.userPool.userPoolId;
    this.userPoolClientId = this.secureControls.userPoolClient.userPoolClientId;
    this.identityPoolId = this.secureControls.identityPool.identityPoolId;
    this.accessLogBucket = this.secureControls.accessLogBucket.bucketName;

    // Output Cognito resources for reference and cross-stack usage
    this.createOutputs(this.secureControls);
  }

  /**
   * Create CloudFormation outputs for important resources
   *
   * @param secureControls - The SecureControls construct containing authentication resources
   */
  private createOutputs(secureControls: SecureControls): void {
    new CfnOutput(this, "UserPoolId", {
      value: secureControls.userPool.userPoolId,
      description: "The ID of the Cognito User Pool",
    });

    new CfnOutput(this, "UserPoolClientId", {
      value: secureControls.userPoolClient.userPoolClientId,
      description: "The ID of the Cognito User Pool Client",
    });

    new CfnOutput(this, "IdentityPoolId", {
      value: secureControls.identityPool.identityPoolId,
      description: "The ID of the Cognito Identity Pool",
    });
  }
}
