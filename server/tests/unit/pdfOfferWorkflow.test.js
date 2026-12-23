import { afterEach, beforeEach, expect, it, jest } from '@jest/globals';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { Readable } from 'node:stream';
import { Types } from 'mongoose';
import { Candidate } from '../../models/recruitment.model.js';
import Organization from '../../models/organization.model.js';
import { OfferLetter, OfferLetterTemplate } from '../../models/lifecycleGap.model.js';
import s3Client from '../../config/s3.js';
import { detectionsToFieldMappings } from '../../helpers/pdfFieldDetector.js';
import { extractPdfTextItems } from '../../helpers/pdfTextExtractor.js';

jest.unstable_mockModule('../../services/lifecycleConfigService.js', () => ({
    assertFeatureEnabled: async () => ({}),
    getOrCreateLifecycleSettings: async () => ({}),
}));
jest.unstable_mockModule('../../services/lifecycleAuditService.js', () => ({
    logLifecycleAudit: async () => {},
}));
const {
    getPdfTemplateTextItems, savePdfTemplateMappings, previewPdfOfferLetter, createOfferLetterFromPdfTemplate,
} = await import('../../services/offerPdfTemplateService.js');

const organizationId = new Types.ObjectId();
const templateId = new Types.ObjectId();
const first = new Types.ObjectId();
const second = new Types.ObjectId();
const key = `${organizationId}/pdf-templates/template.pdf`;
const values = { annualCTC: '800000', hra: '8000', netSalary: '50000', custom_bond_duration: '12 months' };
let template;
let source;
let uploads;

beforeEach(async () => {
    const doc = await PDFDocument.create();
    const page = doc.addPage();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    ['[YOUR FULL NAME]', '[Candidate Email]', '[Company Name]', '[Phone Number]', '[Joining Date]', '{{annualCTC}}', '{{custom_bond_duration}} and {{custom_bond_duration}}', 'Net Salary: 500000'].forEach((text, index) => {
        page.drawText(text, { x: 60, y: 700 - 30 * index, size: 12, font });
    });
    page.drawText('Designation', { x: 60, y: 430, size: 12, font });
    page.drawText('[Job Title]', { x: 260, y: 430, size: 12, font });
    page.drawText('Department / Manager', { x: 60, y: 400, size: 12, font });
    page.drawText('[Department]', { x: 260, y: 400, size: 10, font });
    const departmentEnd = 260 + font.widthOfTextAtSize('[Department]', 10);
    page.drawText('/ [Manager Name]', { x: departmentEnd + 4, y: 400, size: 10, font });
    page.drawText('Employment Type', { x: 60, y: 385, size: 12, font });
    page.drawText('[Full-time / Contract]', { x: 260, y: 385, size: 12, font });
    page.drawText('Annual CTC', { x: 60, y: 370, size: 12, font });
    const styledFont = await doc.embedFont(StandardFonts.HelveticaBoldOblique);
    page.drawText('INR [Amount] per annum', { x: 260, y: 370, size: 12, font: styledFont });
    page.drawText('HRA: [Amount]', { x: 60, y: 310, size: 12, font });
    page.drawText('Net Pay: [Amount]', { x: 60, y: 280, size: 12, font });
    page.drawText('PF: [Amount]', { x: 60, y: 250, size: 12, font });
    page.drawText('Reimbursement: [Amount]', { x: 60, y: 340, size: 12, font });
    const bytes = Buffer.from(await doc.save());
    const items = await extractPdfTextItems(bytes);
    template = {
        _id: templateId,
        version: 1,
        pdfTemplate: { pdfS3Key: key, hasSelectableText: true, extractedTextItems: items },
        save: jest.fn(),
        toObject: () => ({}),
    };
    jest.spyOn(OfferLetterTemplate, 'findOne').mockImplementation(() => Object.assign(Promise.resolve(template), {
        lean: async () => template,
    }));
    source = null;
    uploads = [];
    jest.spyOn(OfferLetter, 'findOne').mockImplementation(query => (
        query._id ? { lean: async () => source } : { sort: () => ({ lean: async () => ({ version: 1 }) }) }
    ));
    jest.spyOn(OfferLetter.prototype, 'save').mockResolvedValue(undefined);
    jest.spyOn(Candidate, 'findOne').mockImplementation(async ({ _id }) => ({
        _id, firstName: String(_id) === String(first) ? 'Asha' : 'Priya', lastName: 'Kumar',
        email: 'candidate@example.com', phone: '5551234567', offerDetails: {}, save: jest.fn(),
    }));
    jest.spyOn(Organization, 'findById').mockReturnValue({
        select: () => ({ lean: async () => ({ name: 'Example Company' }) }),
    });
    jest.spyOn(s3Client, 'send').mockImplementation(async command => {
        if (command.constructor.name === 'GetObjectCommand') return { Body: Readable.from([bytes]) };
        uploads.push(command.input);
        return {};
    });

    const detected = await getPdfTemplateTextItems(organizationId, templateId);
    expect(detected.detectedFields.map(field => field.placeholderToken)).toEqual(
        expect.arrayContaining(['candidateName', 'candidateEmail', 'position', 'companyName', 'phone', 'department', 'startDate']),
    );
    const salaryFields = detected.detectedFields.filter(field => ['annualCTC', 'netSalary', 'hra'].includes(field.placeholderToken));
    expect(salaryFields.map(({ placeholderToken, sourceText }) => [placeholderToken, sourceText])).toEqual([
        ['annualCTC', '{{annualCTC}}'], ['annualCTC', '[Amount]'], ['hra', '[Amount]'], ['netSalary', '[Amount]'],
    ]);
    expect(detected.detectedFields.some(field => field.placeholderToken === 'employeePF')).toBe(false);
    const custom = detected.detectedFields.filter(field => field.placeholderToken === 'custom_bond_duration');
    expect(custom).toHaveLength(2);
    expect(custom[1].x).toBeGreaterThan(custom[0].x);
    await savePdfTemplateMappings(organizationId, templateId, detectionsToFieldMappings(detected.detectedFields),
        {}, {}, [{ token: 'custom_bond_duration', label: 'Bond duration', type: 'text' }]);
    const savedCustom = template.pdfTemplate.fieldMappings.filter(field => field.placeholderToken === 'custom_bond_duration');
    expect(savedCustom.map(field => field.x)).toEqual(custom.map(field => field.x));
});

afterEach(() => jest.restoreAllMocks());

const payload = (fields = values) => ({
    templateId, position: 'Software Engineer', department: 'Customer Support', startDate: '2027-01-05', expiryDate: '2027-01-01', pdfFieldValues: fields,
});
const renderText = async preview => (await extractPdfTextItems(Buffer.from(preview.previewPdfBase64, 'base64')))
    .map(item => item.text);

it('previews actual values, updates on change, and reports missing values without storing preview files', async () => {
    const preview = fields => previewPdfOfferLetter({
        organizationId, candidateId: first, payload: { ...payload(fields), livePreview: true },
    });
    const filled = await preview(values);
    expect(filled.isValid).toBe(true);
    expect(await renderText(filled)).toEqual(expect.arrayContaining(['Asha Kumar', 'candidate@example.com', 'Example Company', '12 months']));
    const rendered = await extractPdfTextItems(Buffer.from(filled.previewPdfBase64, 'base64'));
    expect(rendered).toContainEqual(expect.objectContaining({ text: 'Software Engineer', fontSize: 12 }));
    expect(rendered).toContainEqual(expect.objectContaining({ text: 'Customer Support / [Manager Name]', fontSize: 12 }));
    expect(rendered).toContainEqual(expect.objectContaining({
        text: 'INR 8,00,000 per annum', fontBold: true, fontItalic: true,
    }));
    expect(rendered.map(item => item.text)).toEqual(expect.arrayContaining(['HRA: 8,000', 'Net Pay: 50,000']));
    const changed = await preview({ ...values, annualCTC: '920000', custom_bond_duration: '18 months' });
    expect(await renderText(changed)).toContain('18 months');
    const empty = await preview({});
    expect(empty.isValid).toBe(false);
    expect(empty.missingFields.map(field => field.token)).toEqual(expect.arrayContaining(['annualCTC', 'custom_bond_duration']));
    expect(uploads).toHaveLength(0);
});

it('reuses one template for two candidates and keeps their salary and custom values on their offers', async () => {
    const generate = (candidateId, fields) => createOfferLetterFromPdfTemplate({
        organizationId, candidateId, payload: payload(fields),
    });
    const a = await generate(first, values);
    const b = await generate(second, { ...values, annualCTC: '900000', custom_bond_duration: '6 months' });

    expect(a.salary).toBe(800000);
    expect(b.salary).toBe(900000);
    expect(a.pdfFieldValues.get('custom_bond_duration')).toBe('12 months');
    expect(b.pdfFieldValues.get('custom_bond_duration')).toBe('6 months');
    expect(template.pdfTemplate.customFields).toEqual([{ token: 'custom_bond_duration', label: 'Bond duration', type: 'text' }]);
    expect(uploads[0].Key).not.toBe(uploads[1].Key);
    expect((await extractPdfTextItems(uploads[1].Body)).map(item => item.text)).toContain('Priya Kumar');
    await expect(generate(first, {})).rejects.toMatchObject({ code: 'OFFER_PLACEHOLDER_MISSING' });
});

it('regenerates a draft and creates a separate revision of an issued offer', async () => {
    source = { _id: new Types.ObjectId(), status: 'Draft', version: 1, updatedAt: new Date() };
    const previousId = source._id;
    const update = jest.spyOn(OfferLetter, 'findOneAndUpdate').mockImplementation(async (query, changes) => ({
        _id: previousId, ...changes.$set, toObject: () => ({}),
    }));
    const edit = () => createOfferLetterFromPdfTemplate({
        organizationId, candidateId: first, payload: { ...payload(), sourceOfferId: previousId },
    });
    expect((await edit())._id).toEqual(previousId);
    expect(update.mock.calls[0][0]).toMatchObject({ _id: previousId, organizationId, candidateId: first, status: 'Draft' });
    source = { ...source, status: 'Sent', pdfUrl: 'original-issued.pdf' };
    const revision = await edit();
    expect(revision.revisesOfferId).toEqual(previousId);
    expect(revision.version).toBe(2);
    expect(revision.pdfUrl).not.toBe(source.pdfUrl);
    expect(update).toHaveBeenCalledTimes(1);
});
