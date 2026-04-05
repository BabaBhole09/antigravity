package com.hybris.excelreader.service;

import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.log4j.Logger;

/**
 * Service to parse Excel files using Apache POI.
 * Maps Product Code (Column A) to Image URL/Path (Column B).
 */
public class ExcelParsingService {
    private static final Logger LOG = Logger.getLogger(ExcelParsingService.class);

    /**
     * Parses the excel file and returns a map of Product Code -> Image URL.
     */
    public Map<String, String> parseExcelFile(InputStream inputStream) {
        Map<String, String> productImages = new HashMap<>();
        try (Workbook workbook = WorkbookFactory.create(inputStream)) {
            Sheet sheet = workbook.getSheetAt(0);
            
            // Assuming Row 0 is header: Product Code | Product Image
            for (int i = 1; i <= sheet.getLastRowNum(); i++) {
                Row row = sheet.getRow(i);
                if (row == null) continue;

                String productCode = getCellValueAsString(row.getCell(0));
                String imageUrl = getCellValueAsString(row.getCell(1));

                if (productCode != null && !productCode.isEmpty()) {
                    productImages.put(productCode, imageUrl);
                }
            }
        } catch (Exception e) {
            LOG.error("Error parsing the excel file", e);
        }
        return productImages;
    }

    private String getCellValueAsString(Cell cell) {
        if (cell == null) return null;
        switch (cell.getCellType()) {
            case STRING:
                return cell.getStringCellValue();
            case NUMERIC:
                return String.valueOf((int) cell.getNumericCellValue());
            case BOOLEAN:
                return String.valueOf(cell.getBooleanCellValue());
            default:
                return null;
        }
    }
}
