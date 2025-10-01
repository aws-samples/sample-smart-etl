import { Construct } from "constructs";
import { Duration, RemovalPolicy } from "aws-cdk-lib";
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  IBucket,
} from "aws-cdk-lib/aws-s3";
import { Distribution, ViewerProtocolPolicy } from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../../common/constants";

export interface FrontendProps {
  readonly name: string;
  readonly accessLogBucket: IBucket;
  readonly webAclId: string;
}

export class Frontend extends Construct {
  readonly cloudFrontWebDistribution: Distribution;
  readonly frontendBucket: Bucket;

  constructor(scope: Construct, id: string, props: FrontendProps) {
    super(scope, id);

    const frontendBucket = new Bucket(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}${props.name}-bucket`,
      {
        encryption: BucketEncryption.S3_MANAGED,
        blockPublicAccess: BlockPublicAccess.BLOCK_ALL,
        enforceSSL: true,
        removalPolicy: RemovalPolicy.DESTROY,
        autoDeleteObjects: true,
      }
    );

    const distribution = new Distribution(
      this,
      `${CDK_CONSTRUCT_NAME_PREFIX}Distribution`,
      {
        defaultBehavior: {
          origin:
            origins.S3BucketOrigin.withOriginAccessControl(frontendBucket),
          viewerProtocolPolicy: ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        },
        defaultRootObject: "index.html",
        geoRestriction: {
          locations: ["AU"],
          restrictionType: "whitelist",
        },
        errorResponses: [
          {
            httpStatus: 404,
            ttl: Duration.seconds(0),
            responseHttpStatus: 200,
            responsePagePath: "/index.html",
          },
          {
            httpStatus: 403,
            ttl: Duration.seconds(0),
            responseHttpStatus: 200,
            responsePagePath: "/index.html",
          },
        ],
        enableLogging: true,
        logBucket: props.accessLogBucket,
        logFilePrefix: "Frontend/",
        webAclId: props.webAclId,
      }
    );

    // The S3BucketOrigin.withOriginAccessControl() automatically creates the OAC and bucket policy
    // No manual setup required - CDK handles this internally

    this.frontendBucket = frontendBucket;
    this.cloudFrontWebDistribution = distribution;
  }

  getOrigin(): string {
    return `https://${this.cloudFrontWebDistribution.distributionDomainName}`;
  }
}
