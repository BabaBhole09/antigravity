package com.hybris.excelreader.job;

import de.hybris.platform.cronjob.enums.CronJobResult;
import de.hybris.platform.cronjob.enums.CronJobStatus;
import de.hybris.platform.cronjob.model.CronJobModel;
import de.hybris.platform.servicelayer.cronjob.AbstractJobPerformable;
import de.hybris.platform.servicelayer.cronjob.PerformResult;
import de.hybris.platform.servicelayer.media.MediaService;
import de.hybris.platform.core.model.media.MediaModel;
import de.hybris.platform.product.ProductService;
import de.hybris.platform.core.model.product.ProductModel;
import de.hybris.platform.catalog.CatalogVersionService;
import com.hybris.excelreader.service.ExcelParsingService;
import org.apache.log4j.Logger;
import java.io.InputStream;
import java.net.URL;
import java.util.Map;

/**
 * CronJob to process the uploaded Excel file and upload product images to Backoffice.
 */
public class ExcelReadJobPerformable extends AbstractJobPerformable<CronJobModel> {
    private static final Logger LOG = Logger.getLogger(ExcelReadJobPerformable.class);
    
    private MediaService mediaService;
    private ProductService productService;
    private CatalogVersionService catalogVersionService;
    private ExcelParsingService excelParsingService;

    @Override
    public PerformResult perform(CronJobModel cronJob) {
        LOG.info("Starting Product Image Upload CronJob: " + cronJob.getCode());

        Object mediaObj = getModelService().getPropertyValue(cronJob, "media");

        if (mediaObj instanceof MediaModel) {
            MediaModel excelMedia = (MediaModel) mediaObj;
            try (InputStream is = mediaService.getStreamFromMedia(excelMedia)) {
                
                Map<String, String> productData = excelParsingService.parseExcelFile(is);
                
                for (Map.Entry<String, String> entry : productData.entrySet()) {
                    processProductImage(entry.getKey(), entry.getValue());
                }

                return new PerformResult(CronJobResult.SUCCESS, CronJobStatus.FINISHED);
            } catch (Exception e) {
                LOG.error("Failed to process Excel file", e);
                return new PerformResult(CronJobResult.ERROR, CronJobStatus.FINISHED);
            }
        }

        LOG.warn("No Excel Media file found on CronJob.");
        return new PerformResult(CronJobResult.FAILURE, CronJobStatus.FINISHED);
    }

    private void processProductImage(String productCode, String imageUrl) {
        try {
            ProductModel product = productService.getProductForCode(productCode);
            LOG.info("Processing image for product: " + productCode + " from URL: " + imageUrl);
            
            // Create a new MediaModel for the product image
            MediaModel productMedia = getModelService().create(MediaModel.class);
            productMedia.setCode(productCode + "_image_" + System.currentTimeMillis());
            productMedia.setCatalogVersion(product.getCatalogVersion());
            getModelService().save(productMedia);

            // Download image and set data
            try (InputStream imageStream = new URL(imageUrl).openStream()) {
                mediaService.setDataForMedia(productMedia, imageStream, productCode + ".jpg", "image/jpeg");
                
                // Attach to product (Normal Picture attribute)
                product.setPicture(productMedia);
                getModelService().save(product);
                
                LOG.info("Successfully uploaded and attached image to product: " + productCode);
            }

        } catch (Exception e) {
            LOG.error("Error uploading image for product " + productCode + ": " + e.getMessage());
        }
    }

    public void setMediaService(MediaService mediaService) {
        this.mediaService = mediaService;
    }

    public void setProductService(ProductService productService) {
        this.productService = productService;
    }

    public void setCatalogVersionService(CatalogVersionService catalogVersionService) {
        this.catalogVersionService = catalogVersionService;
    }

    public void setExcelParsingService(ExcelParsingService excelParsingService) {
        this.excelParsingService = excelParsingService;
    }
}
