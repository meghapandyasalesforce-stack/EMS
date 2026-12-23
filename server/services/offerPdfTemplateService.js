import { randomUUID } from 'node:crypto';
/**
 * PDF-based Offer Letter templates — isolated from HTML template flow.
 */

import path from 'path';
import { fileURLToPath } from 'url';
import { Candidate, Recruitment } from '../models/recruitment.model.js';
import Organization from '../models/organization.model.js';
import { OfferLetter, OfferLetterTemplate } from '../models/lifecycleGap.model.js';
import {
    OFFER_PLACEHOLDER_DEFINITIONS,
    buildOfferPlaceholderMap,
    applyPdfDateFormatting,
    amountToWordsINR,
    formatOfferCurrency,
} from '../helpers/offerPlaceholderResolver.js';
import {
    extractPdfTextItems,
    hasSelectableText,
} from '../helpers/pdfTextExtractor.js';
import {
    detectPdfFields,
    detectionsToFieldMappings,
    buildVerificationFieldList,
} from '../helpers/pdfFieldDetector.js';
import { fillPdfTemplateMappings } from '../helpers/pdfTemplateFiller.js';
import {
    normalizeSavedMapping,
    validatePdfMappingConfig,
    validatePdfMappingsAgainstPlaceholders,
    stripExcludedPdfMappings,
} from '../helpers/pdfPlaceholderMappings.js';
import { filterSafePdfMappings } from '../helpers/pdfMappingSafety.js';
import { uploadFile, buildS3Key, getSignedUrl, extractS3Key } from '../helpers/storageHelper.js';
import { assertFeatureEnabled, getOrCreateLifecycleSettings } from './lifecycleConfigService.js';
import { logLifecycleAudit } from './lifecycleAuditService.js';
import logger from '../helpers/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const FINANCIAL_TOKENS = new Set([
    'salary', 'annualCTC', 'salaryWords', 'basicSalary', 'hra', 'specialAllowance',
    'otherAllowance', 'grossSalary', 'employeePF', 'employeeESI', 'employerPF', 'employerESI',
    'gratuity', 'totalDeductions', 'professionalTax', 'tds', 'totalCTC', 'totalCTCMonthly',
    'bonus', 'netSalary',
]);

function isFinancialToken(token) {
    return FINANCIAL_TOKENS.has(token.replace(/Annual$/, ''));
}

export function getPdfOfferInputFields(template) {
    const pdf = template.pdfTemplate;
    const customByToken = new Map((pdf?.customFields || []).map(field => [field.token, field]));
    const inputs = new Map();
    for (const { placeholderToken: token, label } of pdf?.fieldMappings || []) {
        const custom = customByToken.get(token);
        if (custom) inputs.set(token, { token, label: custom.label, type: custom.type, kind: 'custom' });
        else if (isFinancialToken(token)) inputs.set(token, { token, label: label || token, type: token === 'salaryWords' ? 'text' : 'currency', kind: 'financial' });
        else if (['noticePeriod', 'probationPeriod'].includes(token)) {
            inputs.set(token, { token, label: label || token, type: 'text', kind: 'custom' });
        }
    }
    return [...inputs.values()];
}

export function resolvePdfOfferInputs(template, payload, placeholderMap) {
    const values = {};
    const missing = [];
    for (const field of getPdfOfferInputFields(template)) {
        const raw = payload.pdfFieldValues?.[field.token];
        const value = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
        const numeric = field.type === 'number' || field.type === 'currency';
        const valid = value.length > 0 && value.length <= 250
            && (!numeric || (/^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value))))
            && (field.type !== 'date' || (/^\d{4}-\d{2}-\d{2}$/.test(value)
                && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value));
        if (valid) values[field.token] = value;
        else missing.push({ token: field.token, label: field.label });
        placeholderMap[`{{${field.token}}}`] = valid
            ? (field.type === 'currency' ? formatOfferCurrency(Number(value)) : value)
            : '';
    }
    return { values, missing };
}

export const PDF_TEMPLATE_FIELD_GROUPS = Object.freeze([
    {
        group: 'Candidate Information',
        // Candidate email uses an explicit placeholder so letterhead text stays static.
        fields: ['candidateName', 'candidateEmail', 'phone'],
    },
    {
        group: 'Job Information',
        fields: ['position', 'department', 'reportingManager', 'employmentType', 'location', 'companyName'],
    },
    {
        group: 'Offer Information',
        fields: [
            'offerDate', 'startDate', 'annualCTC', 'salaryWords', 'basicSalary', 'basicSalaryAnnual',
            'hra', 'hraAnnual', 'specialAllowance', 'specialAllowanceAnnual',
            'otherAllowance', 'grossSalary', 'grossSalaryAnnual',
            'employeePF', 'employeePFAnnual', 'employeeESI', 'employeeESIAnnual',
            'employerPF', 'employerPFAnnual', 'employerESI', 'employerESIAnnual',
            'gratuity', 'gratuityAnnual', 'totalDeductions', 'totalDeductionsAnnual',
            'professionalTax', 'tds', 'totalCTC', 'totalCTCMonthly', 'probationPeriod', 'noticePeriod',
            'workingHours', 'leaveEntitlement', 'bonus', 'netSalary', 'salary',
        ],
    },
]);

export function listPdfTemplateFieldOptions() {
    const labelByToken = new Map(OFFER_PLACEHOLDER_DEFINITIONS.map((d) => [d.token, d.label]));
    labelByToken.set('candidateEmail', 'Candidate Email');
    labelByToken.set('bonus', 'Bonus');
    labelByToken.set('netSalary', 'Net Salary');
    labelByToken.set('totalCTCMonthly', 'Total CTC (Monthly)');
    labelByToken.set('basicSalaryAnnual', 'Basic Salary (Annual)');
    labelByToken.set('hraAnnual', 'HRA (Annual)');
    labelByToken.set('specialAllowanceAnnual', 'Special Allowance (Annual)');
    labelByToken.set('grossSalaryAnnual', 'Gross Salary (Annual)');
    labelByToken.set('employeePFAnnual', 'Employee PF (Annual)');
    labelByToken.set('employeeESIAnnual', 'Employee ESI (Annual)');
    labelByToken.set('employerPFAnnual', 'Employer PF (Annual)');
    labelByToken.set('employerESIAnnual', 'Employer ESI (Annual)');
    labelByToken.set('gratuityAnnual', 'Gratuity (Annual)');
    labelByToken.set('totalDeductionsAnnual', 'Total Deductions (Annual)');
    return PDF_TEMPLATE_FIELD_GROUPS.map((group) => ({
        group: group.group,
        fields: group.fields.map((token) => ({
            token,
            kind: isFinancialToken(token) ? 'financial' : 'automatic',
            label: labelByToken.get(token) || token,
            placeholderToken: `{{${token}}}`,
        })),
    }));
}

function loadOfferContextJob(organizationId, candidate) {
    if (!candidate?.jobPostingId) return Promise.resolve(null);
    return Recruitment.findOne({ _id: candidate.jobPostingId, organizationId })
        .populate('hiringManager', 'name firstName lastName')
        .lean();
}

async function resolvePdfOfferContext({
    organizationId,
    candidate,
    template,
    offerDraft,
    payload,
    settings,
}) {
    const org = await Organization.findById(organizationId)
        .select('name legalName email phone website address workingHours')
        .lean();
    const job = await loadOfferContextJob(organizationId, candidate);
    const annualCtcRaw = offerDraft?.salary ?? payload.salary ?? candidate?.offerDetails?.salary;
    const placeholderMap = buildOfferPlaceholderMap({
        candidate,
        org,
        offer: offerDraft,
        job,
        settings,
        payload,
    });

    const rawDates = {
        startDate: offerDraft?.startDate ?? payload.startDate ?? candidate?.offerDetails?.startDate,
        offerDate: offerDraft?.createdAt ?? payload.offerDate ?? new Date(),
        offerExpiryDate: offerDraft?.expiryDate ?? payload.expiryDate,
        currentDate: new Date(),
    };

    return {
        placeholderMap: applyPdfMonthlyAmountRounding(
            applyPdfSalaryWordsFormatting(
                applyPdfDateFormatting(placeholderMap, rawDates),
                annualCtcRaw,
            ),
        ),
        org,
        job,
    };
}

/** PDF offer letters typically use "Rupees … Only"; keep HTML amountToWordsINR unchanged. */
function formatSalaryWordsForPdf(amount) {
    const standard = amountToWordsINR(amount);
    if (!standard) return '';
    const flipped = standard.replace(/^(.+?)\s+Rupees Only$/i, 'Rupees $1 Only');
    return flipped || standard;
}

function applyPdfSalaryWordsFormatting(placeholderMap = {}, annualCtc) {
    const result = { ...placeholderMap };
    const words = formatSalaryWordsForPdf(annualCtc);
    if (!words) return result;
    result['{{salaryWords}}'] = words;
    result['{{annualCTCInWords}}'] = words;
    return result;
}

/**
 * PDF display-only: round monthly currency placeholders that come from annual/12
 * (e.g. 16,666.666… → 16,667). Does not change salary calculation / HTML offers.
 */
const PDF_MONTHLY_AMOUNT_TOKENS = Object.freeze([
    'basicSalary', 'hra', 'specialAllowance', 'otherAllowance', 'grossSalary',
    'employeePF', 'employeeESI', 'employerPF', 'employerESI', 'gratuity',
    'totalDeductions', 'totalCTCMonthly', 'professionalTax', 'tds',
]);

function applyPdfMonthlyAmountRounding(placeholderMap = {}) {
    const result = { ...placeholderMap };
    for (const token of PDF_MONTHLY_AMOUNT_TOKENS) {
        const key = `{{${token}}}`;
        const raw = result[key];
        if (raw == null || raw === '') continue;
        const match = String(raw).match(/([\d,]+(?:\.\d+)?)/);
        if (!match) continue;
        const n = Number(String(match[1]).replace(/,/g, ''));
        if (!Number.isFinite(n) || Number.isInteger(n)) continue;
        const rounded = Math.round(n);
        const prefix = String(raw).match(/^(?:Rs\.?\s*|INR\s*)/i)?.[0] || '';
        result[key] = `${prefix}${rounded.toLocaleString('en-IN')}`;
    }
    return result;
}

export function validatePdfTemplateMappings(template, placeholderMap) {
    return validatePdfMappingsAgainstPlaceholders(
        template.pdfTemplate?.fieldMappings || [],
        placeholderMap,
    );
}

function runFieldDetection(extractedTextItems) {
    if (!hasSelectableText(extractedTextItems)) {
        return {
            detectedFields: [],
            detectionStatus: 'no_text',
            detectionSummary: { high: 0, medium: 0, low: 0, notDetected: 0 },
        };
    }

    const placeholderTokens = listPdfTemplateFieldOptions().flatMap(group => group.fields.map(field => field.token));
    const result = detectPdfFields(extractedTextItems, { placeholderTokens });
    const detectedFields = result.detections.filter(field => {
        if (!isFinancialToken(field.placeholderToken)) return true;
        const marker = /^\{\{\s*(\w+)\s*\}\}$/.exec(field.sourceText);
        return marker?.[1].toLowerCase() === field.placeholderToken.toLowerCase()
            || (field.confidenceLevel === 'high' && /^\[amount\]$/i.test(field.sourceText));
    });
    return {
        detectedFields,
        detectionStatus: result.detectionStatus,
        detectionSummary: summarizeDetections(detectedFields),
    };
}

export async function detectPdfTemplateFields(organizationId, templateId, actor, req) {
    await assertFeatureEnabled(organizationId, 'offerLetter', 'Offer letter');
    const template = await OfferLetterTemplate.findOne({
        _id: templateId,
        organizationId,
        templateType: 'pdf',
    });
    if (!template) throw new Error('PDF template not found');

    const extractedTextItems = template.pdfTemplate?.extractedTextItems || [];

    const detection = runFieldDetection(extractedTextItems);
    template.pdfTemplate.detectedFields = detection.detectedFields;
    template.pdfTemplate.detectionStatus = detection.detectionStatus;
    template.pdfTemplate.lastDetectionAt = new Date();
    template.updatedBy = actor?._id;
    await template.save();

    await logLifecycleAudit({
        action: 'Update',
        entityType: 'OfferTemplate',
        entityId: template._id,
        entityName: `${template.name} field detection`,
        req,
        actor,
    });

    return {
        templateId: template._id,
        templateName: template.name,
        hasSelectableText: template.pdfTemplate.hasSelectableText,
        detectionStatus: detection.detectionStatus,
        detectionSummary: detection.detectionSummary,
        detectedFields: detection.detectedFields,
        verificationFields: buildVerificationFieldList(detection.detectedFields),
        pdfUrl: template.pdfTemplate.pdfUrl,
    };
}

function assertPdfMappingsConfigured(template) {
    if (!template.pdfTemplate?.hasSelectableText) {
        throw new Error(
            'This PDF appears to be scanned or image-only and has no selectable text. '
            + 'Use a text-based PDF exported from Word or Google Docs, or set up an OCR-based template.',
        );
    }
    if (!template.pdfTemplate?.mappingsConfigured) {
        throw new Error(
            'PDF template fields are not verified. Open Offer Templates, review detected fields, '
            + 'and confirm the template before generating offers.',
        );
    }
    const mappings = template.pdfTemplate?.fieldMappings || [];
    if (!mappings.length) {
        throw new Error('PDF template has no saved field mappings. Map fields before generating offers.');
    }
    const configCheck = validatePdfMappingConfig(mappings, template.pdfTemplate?.extractedTextItems || []);
    if (!configCheck.ok) {
        const detail = configCheck.errors[0]?.message || 'Invalid field mapping configuration';
        throw new Error(detail);
    }
}

async function generateFilledPdfFile({
    organizationId,
    template,
    placeholderMap,
    fileName,
    returnBytes = false,
}) {
    const pdfS3Key = extractS3Key(template.pdfTemplate?.pdfS3Key || template.pdfTemplate?.pdfUrl);
    if (!pdfS3Key?.startsWith(`${organizationId}/pdf-templates/`)) throw new Error('PDF template file not found in storage');

    // Download template from S3
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const s3Client = (await import('../config/s3.js')).default;
    const { S3_BUCKET } = await import('../config/s3.js');
    const response = await s3Client.send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: pdfS3Key }));
    const chunks = [];
    for await (const chunk of response.Body) chunks.push(chunk);
    const templateBytes = Buffer.concat(chunks);

    let extractedTextItems = template.pdfTemplate?.extractedTextItems || [];
    if (extractedTextItems.length && !extractedTextItems.some(item => item.fontFamily)) {
        try {
            extractedTextItems = await extractPdfTextItems(templateBytes);
        } catch {
            // Keep saved geometry if the original fonts cannot be inspected.
        }
    }
    const mappings = filterSafePdfMappings(
        stripExcludedPdfMappings(template.pdfTemplate?.fieldMappings || []),
        extractedTextItems,
    );

    const filled = await fillPdfTemplateMappings({
        templatePdfBytes: templateBytes,
        mappings,
        placeholderMap,
        extractedTextItems,
        clearMissing: true,
    });
    if (returnBytes) return filled;

    const safeName = String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_');
    const s3Key = buildS3Key('pdf-template', String(organizationId), `generated/${safeName}`);
    await uploadFile(filled, s3Key, 'application/pdf', false);
    const pdfUrl = s3Key; // stored as S3 key; use getSignedUrl to serve
    return { pdfUrl, pdfFileName: safeName };
}

export async function uploadPdfOfferTemplate({
    organizationId,
    file,
    name,
    description,
    actor,
    req,
}) {
    await assertFeatureEnabled(organizationId, 'offerLetter', 'Offer letter');
    if (!file) throw new Error('PDF file is required');
    if (!name?.trim()) throw new Error('Template name is required');

    const buffer = file.buffer;
    if (!buffer?.length) throw new Error('PDF file buffer is empty');

    let extractedTextItems = [];
    try {
        extractedTextItems = await extractPdfTextItems(buffer);
    } catch (error) {
        logger.warn('PDF text extraction failed', { error: error.message });
        throw new Error('Unable to read PDF file. Please upload a valid PDF.');
    }

    const selectable = hasSelectableText(extractedTextItems);
    const detection = runFieldDetection(extractedTextItems);

    // Upload template PDF to S3
    const safeName = String(file.originalname || 'template.pdf').replace(/[^a-zA-Z0-9._-]/g, '_');
    const s3Filename = `template-${Date.now()}-${safeName}`;
    const pdfS3Key = buildS3Key('pdf-template', String(organizationId), s3Filename);
    await uploadFile(buffer, pdfS3Key, 'application/pdf', false);
    const pdfUrl = pdfS3Key;

    const template = await OfferLetterTemplate.create({
        organizationId,
        name: name.trim(),
        description: description?.trim() || '',
        templateType: 'pdf',
        bodyHtml: '',
        pdfTemplate: {
            pdfUrl,
            pdfS3Key,
            pdfFileName: s3Filename,
            originalFileName: file.originalname,
            fileSize: file.size,
            hasSelectableText: selectable,
            mappingsConfigured: false,
            isVerified: false,
            detectionStatus: detection.detectionStatus,
            lastDetectionAt: selectable ? new Date() : null,
            extractedTextItems,
            detectedFields: detection.detectedFields,
            fieldMappings: [],
        },
        createdBy: actor?._id,
    });

    await logLifecycleAudit({
        action: 'Create',
        entityType: 'OfferTemplate',
        entityId: template._id,
        entityName: template.name,
        req,
        actor,
        after: template.toObject(),
    });

    return {
        template,
        hasSelectableText: selectable,
        extractedTextCount: extractedTextItems.length,
        detectedCount: detection.detectedFields.length,
        detectionSummary: detection.detectionSummary,
        verificationFields: buildVerificationFieldList(detection.detectedFields),
        message: !selectable
            ? 'This PDF does not contain selectable text. Automatic field detection is unavailable for this PDF.'
            : `PDF template uploaded. ${detection.detectedFields.length} field(s) detected automatically — please verify and confirm the template.`,
    };
}

function summarizeDetections(detectedFields = []) {
    const summary = { high: 0, medium: 0, low: 0, notDetected: 0 };
    for (const d of detectedFields) {
        if (d.confidenceLevel === 'high') summary.high += 1;
        else if (d.confidenceLevel === 'medium') summary.medium += 1;
        else summary.low += 1;
        if (d.status === 'not_detected') summary.notDetected += 1;
    }
    return summary;
}

export async function getPdfTemplateTextItems(organizationId, templateId) {
    const template = await OfferLetterTemplate.findOne({
        _id: templateId,
        organizationId,
        templateType: 'pdf',
    }).lean();
    if (!template) throw new Error('PDF template not found');
    const pdf = template.pdfTemplate;
    const extractedTextItems = pdf?.extractedTextItems || [];
    // Re-evaluate on read so older uploads recognize explicit placeholders without changing saved mappings.
    const detection = extractedTextItems.length
        ? runFieldDetection(extractedTextItems)
        : null;
    const detectedFields = detection?.detectedFields || (pdf?.detectedFields || []).filter(field => !isFinancialToken(field.placeholderToken));
    return {
        templateId: template._id,
        templateName: template.name,
        hasSelectableText: template.pdfTemplate?.hasSelectableText,
        mappingsConfigured: template.pdfTemplate?.mappingsConfigured === true,
        isVerified: template.pdfTemplate?.isVerified === true,
        detectionStatus: detection?.detectionStatus || pdf?.detectionStatus || 'pending',
        detectionSummary: summarizeDetections(detectedFields),
        extractedTextItems,
        detectedFields,
        verificationFields: buildVerificationFieldList(detectedFields),
        fieldMappings: template.pdfTemplate?.fieldMappings || [],
        customFields: pdf?.customFields || [],
        pdfUrl: template.pdfTemplate?.pdfUrl,
        lastDetectionAt: template.pdfTemplate?.lastDetectionAt,
    };
}

export async function savePdfTemplateMappings(organizationId, templateId, mappings, actor, req, customFields) {
    await assertFeatureEnabled(organizationId, 'offerLetter', 'Offer letter');
    const template = await OfferLetterTemplate.findOne({
        _id: templateId,
        organizationId,
        templateType: 'pdf',
    });
    if (!template) throw new Error('PDF template not found');
    if (!template.pdfTemplate?.hasSelectableText) {
        throw new Error(
            'This PDF does not contain selectable text. It may be scanned or image-only — '
            + 'field mapping requires a text-based PDF exported from Word or Google Docs.',
        );
    }

    const labelByToken = new Map(OFFER_PLACEHOLDER_DEFINITIONS.map((d) => [d.token, d.label]));
    const definitions = customFields ?? template.pdfTemplate.customFields ?? [];
    if (!Array.isArray(definitions) || definitions.length > 40) throw new Error('Invalid custom field definitions');
    const normalizedFields = definitions.map(({ token, label, type }) => {
        if (!/^custom_[a-z0-9_]{1,60}$/.test(token) || typeof label !== 'string' || !label.trim()
            || label.length > 80 || !['text', 'date', 'number', 'currency'].includes(type) || labelByToken.has(token)) {
            throw new Error('Each custom field needs a unique name and a valid type');
        }
        labelByToken.set(token, label.trim());
        return { token, label: label.trim(), type };
    });
    const supported = new Set([...listPdfTemplateFieldOptions().flatMap(group => group.fields.map(field => field.token)),
        ...OFFER_PLACEHOLDER_DEFINITIONS.map(field => field.token), ...normalizedFields.map(field => field.token)]);
    const extractedItems = template.pdfTemplate.extractedTextItems || [];
    const normalized = (mappings || [])
        .map((m) => normalizeSavedMapping(m, extractedItems, labelByToken))
        .filter(Boolean);
    if (normalized.some(field => !supported.has(field.placeholderToken))
        || normalizedFields.some(field => !normalized.some(mapping => mapping.placeholderToken === field.token))) {
        throw new Error('Each custom field needs a matching PDF placeholder or an existing saved mapping');
    }

    const configCheck = validatePdfMappingConfig(normalized, extractedItems);
    if (!configCheck.ok) {
        const err = new Error('Invalid PDF field mapping');
        err.code = 'PDF_MAPPING_INVALID';
        err.errors = configCheck.errors;
        throw err;
    }

    const detection = runFieldDetection(extractedItems);
    const unmappedCustom = detection.detectedFields.find(field => field.placeholderToken.startsWith('custom_')
        && !normalized.some(mapping => mapping.placeholderToken === field.placeholderToken && mapping.page === field.page
            && Math.abs(mapping.x - field.x) < 2 && Math.abs(mapping.y - field.y) < 2));
    if (unmappedCustom) {
        throw new Error(`Configure the name and type for ${unmappedCustom.sourceText}, or remove that placeholder from the source PDF`);
    }

    if (!template.pdfTemplate.isVerified) {
        template.pdfTemplate.detectedFields = detection.detectedFields;
        template.pdfTemplate.detectionStatus = detection.detectionStatus;
        template.pdfTemplate.lastDetectionAt = new Date();
    }
    template.pdfTemplate.customFields = normalizedFields;
    template.pdfTemplate.fieldMappings = normalized;
    template.pdfTemplate.mappingsConfigured = true;
    template.pdfTemplate.isVerified = true;
    template.updatedBy = actor?._id;
    await template.save();

    await logLifecycleAudit({
        action: 'Update',
        entityType: 'OfferTemplate',
        entityId: template._id,
        entityName: `${template.name} mappings`,
        req,
        actor,
    });

    return template;
}

export async function previewPdfOfferLetter({
    organizationId,
    candidateId,
    payload = {},
}) {
    await assertFeatureEnabled(organizationId, 'offerLetter', 'Offer letter');

    const candidate = await Candidate.findOne({ _id: candidateId, organizationId });
    if (!candidate) throw new Error('Candidate not found');

    const template = await OfferLetterTemplate.findOne({
        _id: payload.templateId,
        organizationId,
        templateType: 'pdf',
        isActive: { $ne: false },
    });
    if (!template) throw new Error('PDF offer template not found');
    assertPdfMappingsConfigured(template);

    const settings = await getOrCreateLifecycleSettings(organizationId);
    const defaultExpiryDays = settings.offerPolicy?.defaultExpiryDays ?? 7;
    const expiryDate = payload.expiryDate
        ? new Date(payload.expiryDate)
        : new Date(Date.now() + defaultExpiryDays * 86400000);

    const offerDraft = {
        position: payload.position || candidate.offerDetails?.position,
        department: payload.department,
        salary: payload.salary ?? candidate.offerDetails?.salary,
        benefits: payload.benefits || candidate.offerDetails?.benefits || [],
        startDate: payload.startDate ? new Date(payload.startDate) : candidate.offerDetails?.startDate,
        expiryDate,
        createdAt: new Date(),
        noticePeriod: payload.noticePeriod,
        probationPeriod: payload.probationPeriod,
        workingHours: payload.workingHours,
        companyName: payload.companyName || payload.company,
    };

    const { placeholderMap } = await resolvePdfOfferContext({
        organizationId,
        candidate,
        template,
        offerDraft,
        payload,
        settings,
    });

    const { missing } = resolvePdfOfferInputs(template, payload, placeholderMap);
    const validation = validatePdfTemplateMappings(template, placeholderMap);
    const missingFields = [...new Map([...validation.missing, ...missing].map(field => [field.token.replace(/^\{\{|\}\}$/g, ''), field])).values()];
    if (payload.livePreview) {
        const pdf = await generateFilledPdfFile({ organizationId, template, placeholderMap, returnBytes: true });
        return {
            templateType: 'pdf', isValid: missingFields.length === 0, missingFields,
            previewPdfBase64: Buffer.from(pdf).toString('base64'),
            automaticFields: [
                ['Candidate', 'candidateName'], ['Email', 'candidateEmail'], ['Phone', 'phone'],
                ['Company', 'companyName'],
            ].map(([label, token]) => ({ label, value: placeholderMap[`{{${token}}}`] || '' })),

        };
    }
    if (missingFields.length) return { templateType: 'pdf', isValid: false, missingFields, previewPdfUrl: null };

    const pdf = await generateFilledPdfFile({
        organizationId,
        template,
        placeholderMap,
        fileName: `preview-offer-${candidateId}-${Date.now()}.pdf`,
    });

    const previewPdfUrl = await getSignedUrl(pdf.pdfUrl);

    return {
        templateType: 'pdf',
        templateId: template._id,
        templateName: template.name,
        isValid: true,
        missingFields: [],
        previewPdfUrl,
        // Debug-friendly: confirms which notice value was embedded (not probationNoticeDays)
        resolvedNoticePeriod: placeholderMap['{{noticePeriod}}'] || '',
    };
}

export async function createOfferLetterFromPdfTemplate({
    organizationId,
    candidateId,
    payload,
    actor,
    req,
}) {
    const settings = await assertFeatureEnabled(organizationId, 'offerLetter', 'Offer letter');

    const candidate = await Candidate.findOne({ _id: candidateId, organizationId });
    if (!candidate) throw new Error('Candidate not found');

    const template = await OfferLetterTemplate.findOne({
        _id: payload.templateId,
        organizationId,
        templateType: 'pdf',
        isActive: { $ne: false },
    });
    if (!template) throw new Error('PDF offer template not found');
    assertPdfMappingsConfigured(template);

    const source = payload.sourceOfferId ? await OfferLetter.findOne({
        _id: payload.sourceOfferId, organizationId, candidateId, templateType: 'pdf',
    }).lean() : null;
    if (payload.sourceOfferId && (!source || !['Draft', 'Sent', 'Viewed', 'Countered', 'Declined', 'Expired'].includes(source.status))) {
        throw new Error('This offer cannot be edited or revised');
    }
    const editDraft = source?.status === 'Draft';

    const defaultExpiryDays = settings.offerPolicy?.defaultExpiryDays ?? 7;
    const expiryDate = payload.expiryDate
        ? new Date(payload.expiryDate)
        : new Date(Date.now() + defaultExpiryDays * 86400000);

    const offerData = {
        organizationId,
        candidateId,
        jobPostingId: candidate.jobPostingId,
        templateId: template._id,
        templateVersion: template.version,
        templateType: 'pdf',
        position: payload.position || candidate.offerDetails?.position,
        department: payload.department,
        salary: payload.salary ?? candidate.offerDetails?.salary,
        benefits: payload.benefits || candidate.offerDetails?.benefits || [],
        startDate: payload.startDate ? new Date(payload.startDate) : candidate.offerDetails?.startDate,
        expiryDate,
        status: 'Draft',
        workingHours: payload.workingHours,
        revisesOfferId: editDraft ? source.revisesOfferId : source?._id,
        createdBy: editDraft ? source.createdBy : actor?._id,
        bodyHtml: '',
        // Carried on draft for placeholder resolution only (schema may strip unknown fields)
        noticePeriod: payload.noticePeriod,
        probationPeriod: payload.probationPeriod,
    };

    const lastVersion = await OfferLetter.findOne({ organizationId, candidateId }).sort({ version: -1 }).lean();
    offerData.version = editDraft ? source.version : (lastVersion?.version || 0) + 1;

    let draft = new OfferLetter(offerData);

    const { placeholderMap } = await resolvePdfOfferContext({
        organizationId,
        candidate,
        template,
        offerDraft: draft,
        payload,
        settings,
    });

    const { values, missing } = resolvePdfOfferInputs(template, payload, placeholderMap);
    draft.pdfFieldValues = values;
    const annualCtc = values.annualCTC ?? values.salary ?? values.totalCTC;
    if (annualCtc != null) draft.salary = Number(annualCtc);
    const validation = validatePdfTemplateMappings(template, placeholderMap);
    if (!validation.ok || missing.length) {
        const err = new Error('Missing offer information required by the PDF template');
        err.code = 'OFFER_PLACEHOLDER_MISSING';
        err.missingFields = [...validation.missing, ...missing];
        throw err;
    }

    const pdf = await generateFilledPdfFile({
        organizationId,
        template,
        placeholderMap,
        fileName: `offer-${candidateId}-v${draft.version}-${randomUUID()}.pdf`,
    });

    draft.pdfUrl = pdf.pdfUrl;
    draft.pdfFileName = pdf.pdfFileName;
    draft.activityFeed.push({
        action: 'offer_created',
        description: `Offer letter v${draft.version} created from PDF template`,
        actor: actor?._id,
    });

    if (editDraft) {
        const updated = await OfferLetter.findOneAndUpdate(
            { _id: source._id, organizationId, candidateId, status: 'Draft', updatedAt: source.updatedAt },
            {
                $set: {
                    ...offerData,
                    pdfFieldValues: draft.pdfFieldValues,
                    pdfUrl: draft.pdfUrl,
                    pdfFileName: draft.pdfFileName,
                },
                $push: { activityFeed: { action: 'offer_revised', description: 'Draft PDF regenerated', actor: actor?._id } },
            },
            { new: true, runValidators: true },
        );
        if (!updated) throw new Error('The draft changed while editing. Reopen the offer and try again.');
        draft = updated;
    } else {
        await draft.save();
    }

    // A revision draft must not replace the candidate’s currently issued offer.
    if (source?.status === 'Draft' ? !source.revisesOfferId : !source) {
        candidate.offerDetails = {
            ...(candidate.offerDetails?.toObject?.() || candidate.offerDetails || {}),
            position: draft.position,
            startDate: draft.startDate,
            salary: draft.salary,
            benefits: draft.benefits,
            offerLetter: { url: draft.pdfUrl, sentDate: null, expiryDate: draft.expiryDate },
            status: 'Draft',
        };
        await candidate.save();
    }

    await logLifecycleAudit({
        action: editDraft ? 'Update' : 'Create',
        entityType: 'Offer',
        entityId: draft._id,
        entityName: `Offer v${draft.version}`,
        req,
        actor,
        after: draft.toObject(),
    });

    return draft;
}

export async function confirmPdfTemplateFromDetections(organizationId, templateId, mappings, actor, req) {
    return savePdfTemplateMappings(organizationId, templateId, mappings, actor, req);
}

export default {
    listPdfTemplateFieldOptions,
    uploadPdfOfferTemplate,
    getPdfTemplateTextItems,
    detectPdfTemplateFields,
    savePdfTemplateMappings,
    confirmPdfTemplateFromDetections,
    previewPdfOfferLetter,
    createOfferLetterFromPdfTemplate,
    validatePdfTemplateMappings,
};
