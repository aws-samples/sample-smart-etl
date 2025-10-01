import {
  IdentityPool,
  UserPoolAuthenticationProvider,
} from "@aws-cdk/aws-cognito-identitypool-alpha";
import * as cdk from "aws-cdk-lib";
import {
  AdvancedSecurityMode,
  CfnUserPoolGroup,
  FeaturePlan,
  StandardThreatProtectionMode,
  UserPool,
  UserPoolClient,
} from "aws-cdk-lib/aws-cognito";
import { ManagedPolicy } from "aws-cdk-lib/aws-iam";
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  ObjectOwnership,
} from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";

export class SecureControls extends Construct {
  accessLogBucket: Bucket;
  userPool: UserPool;
  userPoolClient: UserPoolClient;
  identityPool: IdentityPool;

  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id);

    this.accessLogBucket = new Bucket(this, "AccessLogBucket", {
      encryption: BucketEncryption.S3_MANAGED,
      blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      objectOwnership: ObjectOwnership.OBJECT_WRITER,
      autoDeleteObjects: true,
    });

    this.identityPool = new IdentityPool(this, "IdentityPool");

    this.userPool = new UserPool(this, "UserPool", {
      userPoolName: `${id.toLowerCase()}-user-pool`,
      selfSignUpEnabled: false,
      //advancedSecurityMode: AdvancedSecurityMode.ENFORCED,
      standardThreatProtectionMode: StandardThreatProtectionMode.FULL_FUNCTION,
      featurePlan: FeaturePlan.PLUS,
      passwordPolicy: {
        minLength: 8,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: true,
        tempPasswordValidity: cdk.Duration.days(3),
      },
      signInAliases: {
        email: true,
        username: true,
      },
      autoVerify: {
        email: true,
      },
      standardAttributes: {
        email: {
          required: true,
          mutable: false,
        },
      },
      customAttributes: {
        storeId: new cdk.aws_cognito.StringAttribute({ mutable: true }),
      },
    });

    this.userPoolClient = this.userPool.addClient(
      `${id.toLowerCase()}-frontend-client`,
      {
        authFlows: {
          userPassword: true,
          userSrp: true,
        },
      }
    );

    this.identityPool.addUserPoolAuthentication(
      new UserPoolAuthenticationProvider({
        userPool: this.userPool,
        userPoolClient: this.userPoolClient,
      })
    );
  }
}
