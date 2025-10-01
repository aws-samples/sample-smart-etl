#!/bin/bash

# Define the child directories
INFRA_DIR="cdk"
WEBSITE_DIR="website"

# Function to run npm build in a directory
run_npm_build() {
    local dir=$1
    echo "Building $dir..."
    cd "$dir" || exit
    npm run build
    cd ..
    echo "Finished building $dir"
    echo
}

# Main script execution
echo "Starting build process..."

# Run npm build for infra (CDK)
run_npm_build $INFRA_DIR

# Run npm build for website
run_npm_build $WEBSITE_DIR

echo "Build process completed."