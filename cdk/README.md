# Prototype CDK Infrastructure

### CDK Deployment

1. Navigate to the `cdk/` folder
2. Ensure you've already CDK bootrapped and installed all pre-requisites specified within the root README.md file
3. execute `npm install` to install all infra dependencies
4. execute `npm run build` to build the CDK and Website
5. To deploy the infrastructure and website to AWS execute, `npx cdk deploy --all`

## Useful commands

- `npm run build` compile typescript to js
- `npm run watch` watch for changes and compile
- `npm run test` perform the jest unit tests
- `npx cdk deploy` deploy this stack to your default AWS account/region
- `npx cdk diff` compare deployed stack with current state
- `npx cdk synth` emits the synthesized CloudFormation template

### Updating a package

When wishin to add a package to the project you need to add it to the package.json file. To do this just involves an 'npm install <package-id>'.

- Note, after an new package is added, all developers will be required to run an 'npm install' to ensure the package is added to their environment.

### Root build and deployment files

In the root of the project there are 2 files;

1. build-all.sh
2. build-and-deploy.sh

These 2 files either build both the websites and infra folders or builds and deploys them. This is convenient script to aid in deploying or building everything without folder jumping (note will require npm install to have been executed prior in both website and infra folders to ensure all modules exist)
