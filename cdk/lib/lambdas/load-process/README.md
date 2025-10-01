# Load Process Configuration

## Database Configuration

### Automatic Configuration (Recommended)

The load process is designed with automatic database configuration. Database credentials and connection details are managed through environment variables and AWS Secrets Manager ARNs, eliminating the need for manual configuration.

**Key Features:**
- ✅ **Secure**: Uses full AWS Secrets Manager ARNs for credential retrieval
- ✅ **Automatic**: No manual database configuration required in API calls
- ✅ **Consistent**: Same configuration approach across all components (Lambda, Glue jobs)
- ✅ **Production-ready**: Environment-based configuration management

### Default Setup

The CDK stack automatically creates:
1. **MariaDB RDS Instance** with proper VPC configuration
2. **AWS Secrets Manager Secret** containing database credentials
3. **Environment Variables** for Lambda functions with the secret ARN
4. **Glue Job Arguments** with the secret ARN for database access
5. **IAM Permissions** for accessing the secret

### Environment Variables

The following environment variables are automatically configured by the CDK stack:

```bash
DATABASE_SECRET_ARN=arn:aws:secretsmanager:region:account:secret:DatabaseSecret-xxxxx
DATABASE_NAME=SmartetlProtoDatabase
DATABASE_CONNECTION_NAME=mariadb-connection
GLUE_JOB_NAME=s3-csv-processor-job
```

### Using Custom MariaDB Database

If you need to connect to an existing MariaDB database, update the CDK stack configuration:

#### 1. Create Database Secret with Full ARN

Create an AWS Secrets Manager secret with your database credentials:

```json
{
    "host": "your-mariadb-host.com",
    "port": "3306",
    "username": "your_username",
    "password": "your_password",
    "dbname": "your_database_name"
}
```

#### 2. Update CDK Stack

Modify the `load-stack.ts` to reference your custom secret:

```typescript
// Replace the auto-generated secret with your custom secret ARN
const customDatabaseSecret = rds.Secret.fromSecretCompleteArn(
  this, 
  'CustomDatabaseSecret',
  'arn:aws:secretsmanager:region:account:secret:your-custom-secret-name-xxxxx'
);

// Update environment variables
environment: {
  DATABASE_SECRET_ARN: customDatabaseSecret.secretArn,
  DATABASE_NAME: 'your_custom_database_name',
  // ... other variables
}
```

#### 3. Configure Database Permissions

Grant the ETL process necessary permissions:

```sql
CREATE USER 'etl_user'@'%' IDENTIFIED BY 'secure_password';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, DROP, ALTER ON your_target_database.* TO 'etl_user'@'%';
FLUSH PRIVILEGES;
```

## Connection Configuration

The system uses these connection parameters:
- Connection timeout: 30 seconds
- Socket timeout: 60 seconds
- Batch size: 1000 records
- Character encoding: UTF-8

## Required IAM Permissions

The CDK stack automatically configures the necessary IAM permissions. For reference, here are the key permissions required:

### Secrets Manager Access

Both Lambda and Glue roles need permission to read the database secret:

```json
{
    "Effect": "Allow",
    "Action": [
        "secretsmanager:GetSecretValue",
        "secretsmanager:DescribeSecret"
    ],
    "Resource": "arn:aws:secretsmanager:region:account:secret:DatabaseSecret-*"
}
```

### S3 Access

For ETL bucket operations:

```json
{
    "Effect": "Allow",
    "Action": [
        "s3:GetObject",
        "s3:PutObject",
        "s3:DeleteObject",
        "s3:ListBucket"
    ],
    "Resource": [
        "arn:aws:s3:::your-etl-bucket",
        "arn:aws:s3:::your-etl-bucket/*"
    ]
}
```

### Glue Service Permissions

For Glue job execution:

```json
{
    "Effect": "Allow",
    "Action": [
        "glue:StartJobRun",
        "glue:GetJobRun",
        "glue:GetJobRuns",
        "glue:BatchStopJobRun"
    ],
    "Resource": "arn:aws:glue:region:account:job/s3-csv-processor-job"
}
```

## Architecture Overview

```
┌─────────────────┐    ┌──────────────────┐    ┌─────────────────┐
│   Frontend      │    │   Lambda API     │    │   Glue ETL Job  │
│   (React)       │───▶│   (Python)       │───▶│   (PySpark)     │
└─────────────────┘    └──────────────────┘    └─────────────────┘
                                │                        │
                                ▼                        ▼
                       ┌──────────────────┐    ┌─────────────────┐
                       │ Secrets Manager  │    │   MariaDB RDS   │
                       │ (Database Creds) │    │   (Target DB)   │
                       └──────────────────┘    └─────────────────┘
```

## Troubleshooting

### Common Issues

1. **"Secrets Manager can't find the specified secret"**
   - Verify the `DATABASE_SECRET_ARN` environment variable is set correctly
   - Ensure the secret exists in the same region as your Lambda/Glue job
   - Check IAM permissions for `secretsmanager:GetSecretValue`

2. **Database Connection Timeout**
   - Verify VPC configuration allows Glue job to reach MariaDB
   - Check security group rules for port 3306
   - Ensure the Glue VPC connection is properly configured

3. **ETL Job Fails to Start**
   - Check Glue job role has necessary permissions
   - Verify S3 bucket access permissions
   - Review CloudWatch logs for detailed error messages

### Monitoring

- **Lambda Logs**: CloudWatch Logs `/aws/lambda/LoadLambda`
- **Glue Job Logs**: CloudWatch Logs `/aws-glue/jobs/s3-csv-processor-job`
- **ETL Job Status**: Available via the Load Manager UI or API endpoints
