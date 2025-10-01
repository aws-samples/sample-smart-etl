import { RemovalPolicy } from "aws-cdk-lib";
import {
  BlockPublicAccess,
  Bucket,
  BucketEncryption,
  BucketProps,
} from "aws-cdk-lib/aws-s3";
import { Construct } from "constructs";
import {
  PythonFunctionProps,
  PythonFunction,
  PythonLayerVersion,
} from "@aws-cdk/aws-lambda-python-alpha";
import { Runtime } from "aws-cdk-lib/aws-lambda";
import * as path from "path";

//entry: path.join(__dirname, '../layers/my-python-layer'),  // Directory containing requirements.txt

export interface PythonLambdaLayer {
  name: string;
  entry: string;
  description: string;
}

export interface PythonLambdaProps extends PythonFunctionProps {
  lambdaLayers?: PythonLambdaLayer[];
  name: string;
}

export class PythonLambda extends Construct {
  public readonly lambda: PythonFunction;
  public readonly lambdaLayers: PythonLayerVersion[];

  constructor(scope: Construct, id: string, props: PythonLambdaProps) {
    super(scope, id);

    this.lambdaLayers = [];

    // Prepare the Lambda Layers specifically used for this Lambda.
    if (props.lambdaLayers) {
      for (const layer of props.lambdaLayers) {
        this.lambdaLayers.push(
          PythonLambda.createPythonLambdaLayer(this, {
            entry: layer.entry,
            runtime: props.runtime,
            name: layer.name,
            description: layer.description,
          })
        );
      }
    }

    // Extract standard PythonFunctionProps by excluding custom properties
    const { lambdaLayers, ...pythonFunctionProps } = props;

    // Create the lambda function with the extracted props and add the layers
    this.lambda = new PythonFunction(this, `Lambda\${props.name}`, {
      ...pythonFunctionProps,
      layers: [...(props.layers || []), ...this.lambdaLayers],
    });
  }

  static createPythonLambdaLayer(scope: Construct, props: PythonLambdaProps) {
    return new PythonLayerVersion(scope, `LambdaLayer${props.name}`, {
      entry: props.entry,
      compatibleRuntimes: [props.runtime],
      layerVersionName: props.name,
      description: props.description,
    });
  }
}
