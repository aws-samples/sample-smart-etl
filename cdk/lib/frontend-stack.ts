import { Stack, CfnOutput, StackProps } from "aws-cdk-lib";
import { Construct } from "constructs";
import { Frontend } from "./constructs/frontend";
import { Bucket } from "aws-cdk-lib/aws-s3";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";

interface FrontendStackProps extends StackProps {
  readonly webAclId: string;
  readonly accessLogBucketName: string;
}

/**
 * Frontend UI Website (REACT)
 */
export class FrontendStack extends Stack {
  /**
   * Frontend - UI
   */
  public readonly frontend: Frontend;

  // CloudFront distribution domain name
  public readonly cloudFrontUrl: string;

  constructor(scope: Construct, id: string, props: FrontendStackProps) {
    super(scope, id, props);

    this.frontend = new Frontend(this, `${CDK_CONSTRUCT_NAME_PREFIX}Frontend`, {
      name: "PrototypeUI",
      webAclId: props.webAclId,
      accessLogBucket: Bucket.fromBucketName(
        this,
        `${CDK_CONSTRUCT_NAME_PREFIX}SecureAccessLogBucket`,
        props.accessLogBucketName
      ),
    });

    this.cloudFrontUrl = this.frontend.getOrigin();

    // Output CloudFront URL
    new CfnOutput(this, "CloudFrontUrl", {
      value: this.cloudFrontUrl,
      description: "The URL of the CloudFront distribution",
      exportName: "CloudFrontUrl",
    });
  }
}
