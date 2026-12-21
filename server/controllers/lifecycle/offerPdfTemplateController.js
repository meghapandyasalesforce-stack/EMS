import mongoose from 'mongoose';
import { OfferLetterTemplate } from '../../models/lifecycleGap.model.js';
import { sendDocumentFile } from '../../helpers/documentFileStorageHelper.js';
import { extractS3Key } from '../../helpers/storageHelper.js';
import asyncHandler from '../../middlewares/asyncHandler.js';
import { getOrganizationId } from '../../helpers/organizationHelper.js';
import {
    listPdfTemplateFieldOptions,
    uploadPdfOfferTemplate,
    getPdfTemplateTextItems,
    detectPdfTemplateFields,
    savePdfTemplateMappings,
    previewPdfOfferLetter,
} from '../../services/offerPdfTemplateService.js';

const orgId = (req) => getOrganizationId(req);
const actor = (req) => req.employee || req.user;

export const getPdfTemplateFile = asyncHandler(async (req, res) => {
    const organizationId = orgId(req);
    if (!organizationId || !mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ success: false, message: 'PDF template not found' });
    }

    const template = await OfferLetterTemplate.findOne({
        _id: req.params.id,
        organizationId,
        templateType: 'pdf',
    }).select('pdfTemplate.pdfS3Key pdfTemplate.pdfUrl pdfTemplate.pdfFileName').lean();
    const pdf = template?.pdfTemplate;
    const key = extractS3Key(pdf?.pdfS3Key || pdf?.pdfUrl);
    if (!key?.startsWith(`${organizationId}/pdf-templates/`)) {
        return res.status(404).json({ success: false, message: 'The template PDF is unavailable' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return sendDocumentFile(res, {
        s3Key: key,
        downloadName: pdf.pdfFileName || 'offer-template.pdf',
        mimeType: 'application/pdf',
        inline: true,
    });
});

export const getPdfTemplateFields = async (_req, res) => {
    return res.json({ success: true, data: listPdfTemplateFieldOptions() });
};

export const postPdfTemplateUpload = async (req, res) => {
    try {
        req.organizationId = orgId(req);
        const result = await uploadPdfOfferTemplate({
            organizationId: orgId(req),
            file: req.file,
            name: req.body.name,
            description: req.body.description,
            actor: actor(req),
            req,
        });
        return res.status(201).json({
            success: true,
            data: result.template,
            meta: {
                hasSelectableText: result.hasSelectableText,
                extractedTextCount: result.extractedTextCount,
                detectedCount: result.detectedCount,
                detectionSummary: result.detectionSummary,
                verificationFields: result.verificationFields,
            },
            message: result.message,
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

export const getPdfTemplateExtract = async (req, res) => {
    try {
        const data = await getPdfTemplateTextItems(orgId(req), req.params.id);
        return res.json({ success: true, data });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

export const postPdfTemplateDetect = async (req, res) => {
    try {
        const data = await detectPdfTemplateFields(orgId(req), req.params.id, actor(req), req);
        return res.json({ success: true, data, message: 'Field detection completed' });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};

export const putPdfTemplateMappings = async (req, res) => {
    try {
        const template = await savePdfTemplateMappings(
            orgId(req),
            req.params.id,
            req.body.mappings,
            actor(req),
            req,
            req.body.customFields,
        );
        return res.json({ success: true, data: template, message: 'Template confirmed' });
    } catch (error) {
        if (error.code === 'PDF_MAPPING_INVALID') {
            return res.status(400).json({
                success: false,
                message: error.message,
                errors: error.errors,
            });
        }
        return res.status(400).json({ success: false, message: error.message });
    }
};

export const postPdfOfferPreview = async (req, res) => {
    try {
        const { candidateId, ...payload } = req.body;
        if (!candidateId) {
            return res.status(400).json({ success: false, message: 'candidateId is required' });
        }
        const preview = await previewPdfOfferLetter({
            organizationId: orgId(req),
            candidateId,
            payload,
        });
        return res.json({ success: true, data: preview });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message });
    }
};
