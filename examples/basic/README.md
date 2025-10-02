# SMART ETL - General Example

As part of the Sample Smart ETL Solution this basic example has been included to help users get a grasp of the flow of the system.

To get an ETL migration done you'll generally follow these steps

1.  Create or re-use an existing target schema (Schemas managed in Schema Manager)
2.  Create a Migration job (via Migrations) and associate a target schema to it
3.  Work through the Migration process flow;
    - Uploads source .csv files
    - Perform analysis on those csv files (this gathers information on the data and identifies the schema)
    - If desired perform pre-processing activities on the source data, e.g. Uppercase/Lowercase a column
    - Generate an initial Mapping Transformation rule set (AI Assisted)
    - Complete the mapping transformation rule set till it's 100% valid
    - Trigger AI to generate the transform code
    - Execute the code on the source data and preview to validate it looks good
    - Iterate through the process till you're happy

## Create a Target Schema

In the Schema Manager (left navigation menu), click on "Import Schema", in the "YAML Schema" import type select "Upload File" and upload the **_basic_schema.yaml_** file from _/examples/basic_ once uploaded, click the **Import** button.

![Import schema](/examples/basic/images/import_schema.png)

## Create a new Migration

Select "Migrations" from the left navigation menu, click "New Migration", enter a Job Name and select the "basic_example" schema created in the previous step, click "Create Migration", then click "Continue to ETL Process".

![Create migration](/examples/basic/images/create_migration.png)

### Source Analysis & Preprocessing

In the Source Data Management pane select "Upload Files" tab, "Choose files" and upload the 3 provided csv's (examples/basic folder);

1. customers.csv
2. orders.csv
3. products.csv

Once all files are in an "Uploaded" status, click the "Analyze All Files" button, to perform an analysis on the files and infer the source schema.

![Uploaded and Analyzed](/examples/basic/images/upload_analyzed.png)

You can view the Analysis outcomes via the analysis tab for each uploaded file, identify data quality, and view the identified schema for each file.

The **Preprocessing Rules** tab permits you to apply various basic transform rules on the data prior (we won't apply any in this example).

The **AI Assessment** tab performs an analysis on the source and target schemas and some of the data to identify the potential of a migration, and give some insight.

To continue to be able to generate mappings all files must be in a processed state. Click on "Process Data" action beside each file, once processing is complete the **Mapping Generation** tab will become active, navigate to it.

### Mapping Generation

To obtain a foundational mappings to start off with, click the **Generate Mappings** button, you can then alternate between each target table via the target table dropdown to prepare the mappings.

#### customer table

Enter the values as follows

![customer mappings](/examples/basic/images/customer_mappings.png)

#### purchases table

![purchases mappings](/examples/basic/images/purchases_mappings.png)

Enter the values as follows

Once all table mappings have been defined as above, important to press **Save Mappings**, then click **Validate All Tables** button, this should give you a validation score of 100% (meaning you can proceed), which should activate the **Code Generation** tab. Navigate to Code Generation

### Code Generation

Your initial attempt to generate the transfomration code you'll be presented with a **Generate Code** button, click it.

![generate](/examples/basic/images/generate.png)

Tranformation code may take a minute or two to be created...

Once successfully created you will see a list of generated files, one file for each tranformation table, and a pythong requirements.txt file. You can view the code for these files by clicking the "view code" associated buttons.

![generated](/examples/basic/images/generated.png)

You may now proceed to the **Execution** tab.

### Execution

Click on the **Execute All** button, this will run the generated code against the source csv data. Once completed you will be able to preview the data.

![executed](/examples/basic/images/executed.png)

To download the csv's, click on "Load Manager" left navigation menu or "Go to Load Manager" in the execution history pane. Select the migration id for the migration from the drop down pane, and click "Download" action for each file of interest.

![download](/examples/basic/images/download.png)
