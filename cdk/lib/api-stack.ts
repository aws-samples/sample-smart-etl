import {
  aws_apigateway,
  StackProps,
  Stack,
  CfnOutput,
  Duration,
} from "aws-cdk-lib";
import { Construct } from "constructs";
import {
  AuthorizationType,
  Cors,
  LambdaIntegration,
  RestApi,
} from "aws-cdk-lib/aws-apigateway";
import { UserPool } from "aws-cdk-lib/aws-cognito";
import { CDK_CONSTRUCT_NAME_PREFIX } from "../common/constants";
import { PythonFunction } from "@aws-cdk/aws-lambda-python-alpha";

export interface ApiStackProps extends StackProps {
  userPool: UserPool;
  migrationsLambda: PythonFunction;
  sourceDataLambda: PythonFunction;
  mappingsLambda: PythonFunction;
  loadLambda: PythonFunction;
  schemaLambda: any; // DockerImageFunction
  codeGenerationLoadBalancer?: any; // ApplicationLoadBalancer - optional for backward compatibility
  codeExecutionLoadBalancer?: any; // ApplicationLoadBalancer - optional for backward compatibility
}

export class ApiStack extends Stack {
  public readonly api: RestApi;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    // Cognito Pool Authorizer for API
    const authorizer = new aws_apigateway.CognitoUserPoolsAuthorizer(
      this,
      "Authorizer",
      {
        cognitoUserPools: [props.userPool],
      }
    );

    this.api = new RestApi(this, `${CDK_CONSTRUCT_NAME_PREFIX}EtlRestApi`, {
      restApiName: `${CDK_CONSTRUCT_NAME_PREFIX}RestAPI`,
      description: "RESTful APIs for Migrations ETL tool",
      deployOptions: {
        stageName: "prod",
      },
      binaryMediaTypes: [
        "multipart/form-data",
        "application/octet-stream",
        "image/*",
        "application/pdf",
      ],
      defaultCorsPreflightOptions: {
        allowCredentials: true,
        allowOrigins: Cors.ALL_ORIGINS,
        allowMethods: Cors.ALL_METHODS,
        allowHeaders: Cors.DEFAULT_HEADERS.concat([
          "Authorization",
          "Content-Type",
          "X-Amz-Date",
          "X-Api-Key",
          "X-Amz-Security-Token",
          "Access-Control-Allow-Origin",
          "Access-Control-Allow-Methods",
          "Access-Control-Allow-Headers",
          "Access-Control-Allow-Credentials",
        ]),
      },
      defaultMethodOptions: {
        authorizationType: AuthorizationType.COGNITO,
        authorizer,
      },
    });

    // Add source-data lambda to /source-data path
    const sourceResource = this.api.root.addResource("source-data");
    const sourceIntegration = new LambdaIntegration(props.sourceDataLambda, {
      proxy: true,
      allowTestInvoke: false,
    });
    const sourceProxyResource = sourceResource.addResource("{proxy+}");
    sourceProxyResource.addMethod("ANY", sourceIntegration);

    // Add mappings-data lambda to /mappings path
    const mappingsResource = this.api.root.addResource("mappings");
    const mappingsIntegration = new LambdaIntegration(props.mappingsLambda, {
      proxy: true,
      allowTestInvoke: false,
      timeout: Duration.seconds(29), // Maximum API Gateway timeout
    });
    const mappingsProxyResource = mappingsResource.addResource("{proxy+}");
    mappingsProxyResource.addMethod("ANY", mappingsIntegration);

    // Add schema lambda to /schemas path (consistent with other services)
    const schemasResource = this.api.root.addResource("schemas");
    const schemaIntegration = new LambdaIntegration(props.schemaLambda, {
      proxy: true,
      allowTestInvoke: false,
    });
    const schemasProxyResource = schemasResource.addResource("{proxy+}");
    schemasProxyResource.addMethod("ANY", schemaIntegration);

    // Also handle direct /schemas requests (without proxy)
    schemasResource.addMethod("ANY", schemaIntegration);

    // Add load lambda to /load path
    const loadResource = this.api.root.addResource("load");
    const loadIntegration = new LambdaIntegration(props.loadLambda, {
      proxy: true,
      allowTestInvoke: false,
    });
    const loadProxyResource = loadResource.addResource("{proxy+}");
    loadProxyResource.addMethod("ANY", loadIntegration);

    // Also handle direct /load requests (without proxy)
    loadResource.addMethod("ANY", loadIntegration);

    // Add etl lambda to /etl path (using the same load lambda)
    const etlResource = this.api.root.addResource("etl");
    const etlIntegration = new LambdaIntegration(props.loadLambda, {
      proxy: true,
      allowTestInvoke: false,
    });
    const etlProxyResource = etlResource.addResource("{proxy+}");
    etlProxyResource.addMethod("ANY", etlIntegration);

    // Also handle direct /etl requests (without proxy)
    etlResource.addMethod("ANY", etlIntegration);

    // Add code generation service via VPC Link if provided
    if (props.codeGenerationLoadBalancer) {
      const vpcLink = new aws_apigateway.VpcLink(
        this,
        "CodeGenerationVpcLink",
        {
          targets: [props.codeGenerationLoadBalancer],
          description: "VPC Link for Code Generation ECS Service",
        }
      );

      const codeGenerationResource = this.api.root.addResource(
        "code-generation",
        {
          defaultCorsPreflightOptions: {
            allowCredentials: true,
            allowOrigins: Cors.ALL_ORIGINS,
            allowMethods: Cors.ALL_METHODS,
            allowHeaders: Cors.DEFAULT_HEADERS.concat(["Authorization"]),
          },
        }
      );

      const codeGenerationIntegration = new aws_apigateway.HttpIntegration(
        `http://${props.codeGenerationLoadBalancer.loadBalancerDnsName}/code-generation/{proxy}`,
        {
          httpMethod: "ANY",
          proxy: true,
          options: {
            vpcLink,
            requestParameters: {
              "integration.request.path.proxy": "method.request.path.proxy",
              "integration.request.header.Authorization":
                "method.request.header.Authorization",
            },
            integrationResponses: [
              {
                statusCode: "200",
                responseParameters: {
                  "method.response.header.Access-Control-Allow-Origin": "'*'",
                  "method.response.header.Access-Control-Allow-Methods":
                    "'GET,POST,PUT,DELETE,OPTIONS'",
                  "method.response.header.Access-Control-Allow-Headers":
                    "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'",
                },
              },
            ],
          },
        }
      );

      const codeGenerationProxyResource =
        codeGenerationResource.addResource("{proxy+}");
      codeGenerationProxyResource.addMethod("ANY", codeGenerationIntegration, {
        authorizationType: AuthorizationType.COGNITO,
        authorizer,
        requestParameters: {
          "method.request.path.proxy": true,
          "method.request.header.Authorization": true,
        },
        methodResponses: [
          {
            statusCode: "200",
            responseParameters: {
              "method.response.header.Access-Control-Allow-Origin": true,
              "method.response.header.Access-Control-Allow-Methods": true,
              "method.response.header.Access-Control-Allow-Headers": true,
              "method.response.header.Access-Control-Allow-Credentials": true,
            },
          },
        ],
      });
    }

    // Add code execution service via VPC Link if provided
    if (props.codeExecutionLoadBalancer) {
      const codeExecVpcLink = new aws_apigateway.VpcLink(
        this,
        "CodeExecutionVpcLink",
        {
          targets: [props.codeExecutionLoadBalancer],
          description: "VPC Link for Code Execution ECS Service",
        }
      );

      const codeExecutionResource = this.api.root.addResource(
        "code-execution",
        {
          defaultCorsPreflightOptions: {
            allowCredentials: true,
            allowOrigins: Cors.ALL_ORIGINS,
            allowMethods: Cors.ALL_METHODS,
            allowHeaders: Cors.DEFAULT_HEADERS.concat(["Authorization"]),
          },
        }
      );

      const codeExecutionIntegration = new aws_apigateway.HttpIntegration(
        `http://${props.codeExecutionLoadBalancer.loadBalancerDnsName}/code-execution/{proxy}`,
        {
          httpMethod: "ANY",
          proxy: true,
          options: {
            vpcLink: codeExecVpcLink,
            requestParameters: {
              "integration.request.path.proxy": "method.request.path.proxy",
              "integration.request.header.Authorization":
                "method.request.header.Authorization",
            },
            integrationResponses: [
              {
                statusCode: "200",
                responseParameters: {
                  "method.response.header.Access-Control-Allow-Origin": "'*'",
                  "method.response.header.Access-Control-Allow-Methods":
                    "'GET,POST,PUT,DELETE,OPTIONS'",
                  "method.response.header.Access-Control-Allow-Headers":
                    "'Content-Type,X-Amz-Date,Authorization,X-Api-Key,X-Amz-Security-Token'",
                },
              },
            ],
          },
        }
      );

      const codeExecutionProxyResource =
        codeExecutionResource.addResource("{proxy+}");
      codeExecutionProxyResource.addMethod("ANY", codeExecutionIntegration, {
        authorizationType: AuthorizationType.COGNITO,
        authorizer,
        requestParameters: {
          "method.request.path.proxy": true,
          "method.request.header.Authorization": true,
        },
        methodResponses: [
          {
            statusCode: "200",
            responseParameters: {
              "method.response.header.Access-Control-Allow-Origin": true,
              "method.response.header.Access-Control-Allow-Methods": true,
              "method.response.header.Access-Control-Allow-Headers": true,
              "method.response.header.Access-Control-Allow-Credentials": true,
            },
          },
        ],
      });
    }

    // Add migrations lambda to root proxy (must be last)
    const migrationsIntegration = new LambdaIntegration(
      props.migrationsLambda,
      {
        proxy: true,
        allowTestInvoke: false,
      }
    );

    const proxyResource = this.api.root.addResource("{proxy+}");
    proxyResource.addMethod("ANY", migrationsIntegration);

    new CfnOutput(this, "ApiUrl", {
      value: this.api.url,
      description: "The REST API URL",
    });
  }
}
