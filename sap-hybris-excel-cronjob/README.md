# SAP Hybris Excel CronJob Extension (`excelreader`)

This extension provides a background CronJob to process uploaded Excel files (Media).

## Project Structure
- `extensioninfo.xml`: Hybris extension metadata.
- `resources/excelreader-items.xml`: Defines the `ExcelReadCronJob` type with a `media` attribute.
- `src/com/hybris/excelreader/job/ExcelReadJobPerformable.java`: Main Java logic for the CronJob.
- `src/com/hybris/excelreader/service/ExcelParsingService.java`: Excel parsing logic using **Apache POI**.
- `resources/excelreader-spring.xml`: Spring bean configuration.
- `external-dependencies.xml`: Lists official Maven dependencies for Apache POI.

## How to use
1. Copy the `excelreader` folder to your Hybris project's `bin/custom` directory.
2. Add `excelreader` to your `config/localextensions.xml`.
3. Run `ant all` to build the extension.
4. Start the Hybris server and perform a **System Update** in HAC or via `ant updatesystem`.
5. In Backoffice (or HMC), create a new **ExcelReadCronJob**.
6. Assign a Media object containing your Excel file to the `media` field.
7. Run the CronJob and check the logs (`ExcelReadJobPerformable`) for the parsed data.

## Requirements
- SAP Commerce Cloud (Hybris) Platform
- Apache POI (Defined in `external-dependencies.xml`)
