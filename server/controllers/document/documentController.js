import { attachAssignedHr, decisionActorName } from '../../helpers/hrAssignment.js';
import AuditLog from '../../models/auditLog.model.js';
import path from 'path';
import crypto from 'crypto';
import { Document, DocumentRequest } from '../../models/document.model.js';
import Employee from '../../models/employee.model.js';
import { OffboardingWorkflow, OnboardingWorkflow } from '../../models/onboarding.model.js';
import { getOrganizationId, addOrganizationFilter } from '../../helpers/organizationHelper.js';
import logger from '../../helpers/logger.js';
import { notify } from '../../helpers/notificationManager.js';
import { emitOffboardingChangedAsync, emitOnboardingChangedAsync, runInBackground } from '../../helpers/backgroundTasks.js';
import { synchronizeOnboardingWorkflows } from '../../services/onboardingService.js';
import {
    addOffboardingActivity,
    saveOffboardingWorkflow,
    synchronizeOffboardingDocuments,
} from '../../services/offboardingService.js';
import asyncHandler from '../../middlewares/asyncHandler.js';
import { createEmployeeJobOrGenericDocument, mimeToDocumentTypeEnum } from '../../helpers/employeeDocumentUploadHelper.js';
import { canAccessHrDocumentManagement } from '../../helpers/functionalRolesHelper.js';
import { resolveAuthContext } from '../../helpers/permissionService.js';
import { uploadFile, deleteFile, buildS3Key } from '../../helpers/storageHelper.js';
import { sendDocumentFile } from '../../helpers/documentFileStorageHelper.js';

const DOCUMENT_CATEGORIES = ['Employee', 'Company', 'Policy', 'Contract', 'Certificate',
  'Training', 'Compliance', 'Financial', 'Legal', 'Other'];

const synchronizeEmployeeOnboardingDocuments = (document) => {
    const organizationId = document?.organizationId;
    const employeeId = document?.uploadedBy?._id || document?.uploadedBy;
    const offboardingEmployeeId = document?.relatedTo === 'Employee' && document?.relatedId
        ? document.relatedId
        : employeeId;
    if (!organizationId || !employeeId || document?.category !== 'Employee') return;

    runInBackground('onboarding-document-sync', async () => {
        await synchronizeOnboardingWorkflows(organizationId);
        const workflowIds = await OnboardingWorkflow.find({
            organizationId,
            employeeId,
            isTemplate: { $ne: true },
        }).distinct('_id');
        workflowIds.forEach((workflowId) => emitOnboardingChangedAsync(organizationId, workflowId));

        const offboardingWorkflows = await OffboardingWorkflow.find({
            organizationId,
            employeeId: offboardingEmployeeId,
        });
        for (const workflow of offboardingWorkflows) {
            const changed = await synchronizeOffboardingDocuments(workflow);
            if (changed) {
                await workflow.save();
                emitOffboardingChangedAsync(organizationId, workflow._id);
            }
        }
    });
};

const ensureAuthContext = async (req) => {
    if (req.authContext || !req.decoded) return;
    req.authContext = await resolveAuthContext(req.decoded, req);
};

/** Same gate as requireHrDocumentAccess — org admin, HR manager/executive, or HR staff. */
const canRequesterAccessHrDocuments = async (req) => {
    await ensureAuthContext(req);
    return canAccessHrDocumentManagement(req);
};

const loadEmployeeDocumentContext = async (req) => {
    const canManageAllEmployeeDocuments = await canRequesterAccessHrDocuments(req);

    if (!req.employee?._id) {
        return {
            isHr: canManageAllEmployeeDocuments,
            employeeId: null,
            employee: null,
        };
    }

    const employee = await Employee.findById(req.employee._id)
        .select('department assignedRole functionalRoles position jobTitle')
        .populate('assignedRole', '_id')
        .lean();

    if (!employee) {
        return {
            isHr: canManageAllEmployeeDocuments,
            employeeId: req.employee._id,
            employee: null,
        };
    }

    return {
        isHr: canManageAllEmployeeDocuments,
        employeeId: req.employee._id,
        employee,
    };
};

/** HR-uploaded company-wide docs (Public, not employee-confidential). */
const buildHrPublicCompanyDocumentCriteria = (employeeId) => ({
    uploadedBy: { $ne: employeeId },
    requiresApproval: false,
    approvalStatus: { $in: ['Approved', null] },
    accessLevel: 'Public',
    category: { $ne: 'Employee' },
    'metadata.additionalInfo.documentPurpose': { $ne: 'EXPERIENCE_LETTER' },
});

const buildAssignedEmployeeDocumentCriteria = (employeeId) => ({
    relatedTo: 'Employee',
    relatedId: employeeId,
    isActive: { $ne: false },
    approvalStatus: { $in: ['Approved', null] },
});

/** Documents an employee may list and download (own uploads + HR/org shared). */
const buildEmployeeDocumentQuery = (employeeId, employee) => ({
    $or: [
        { uploadedBy: employeeId },
        buildAssignedEmployeeDocumentCriteria(employeeId),
        buildHrPublicCompanyDocumentCriteria(employeeId),
        {
            accessLevel: 'Department',
            allowedDepartments: { $in: [employee.department] },
            approvalStatus: { $in: ['Approved', null] },
        },
        {
            accessLevel: 'Role',
            allowedRoles: employee.assignedRole?._id || { $exists: false },
            approvalStatus: { $in: ['Approved', null] },
        },
        {
            accessLevel: 'Specific',
            allowedEmployees: employeeId,
            approvalStatus: { $in: ['Approved', null] },
        },
    ],
});

/** Employee can download own uploads (any status/active) + active shared org docs. */
const buildEmployeeDownloadQuery = (employeeId, employee) => ({
    $or: [
        { uploadedBy: employeeId },
        buildAssignedEmployeeDocumentCriteria(employeeId),
        {
            ...buildHrPublicCompanyDocumentCriteria(employeeId),
            isActive: { $ne: false },
        },
        {
            isActive: { $ne: false },
            accessLevel: 'Department',
            allowedDepartments: { $in: [employee.department] },
            approvalStatus: { $in: ['Approved', null] },
        },
        {
            isActive: { $ne: false },
            accessLevel: 'Role',
            allowedRoles: employee.assignedRole?._id || { $exists: false },
            approvalStatus: { $in: ['Approved', null] },
        },
        {
            isActive: { $ne: false },
            accessLevel: 'Specific',
            allowedEmployees: employeeId,
            approvalStatus: { $in: ['Approved', null] },
        },
    ],
});

const assertHrDocumentAccess = async (req, res) => {
    if (!(await canRequesterAccessHrDocuments(req))) {
        res.status(403).json({
            success: false,
            message: 'Only HR can access all employee documents',
            code: 'HR_ONLY',
        });
        return false;
    }
    return true;
};

const findOwnDocument = async (req, res, documentId) => {
    const employeeId = req.employee?._id;
    if (!employeeId) {
        res.status(401).json({
            success: false,
            message: 'Employee authentication required',
        });
        return null;
    }

    const document = await Document.findOne(
        addOrganizationFilter(req, {
            _id: documentId,
            uploadedBy: employeeId,
            isActive: { $ne: false },
        })
    );

    if (!document) {
        res.status(404).json({
            success: false,
            message: 'Document not found or you do not have access',
        });
        return null;
    }

    return document;
};

const EMPLOYEE_UPLOAD_CATEGORIES = ['Employee', 'Certificate', 'Contract', 'Legal', 'Other'];

/** Employee self-delete: only while HR has not yet approved or rejected. */
const employeeMayDeleteOwnDocument = (document) => {
    if (!document || document.isActive === false) return false;
    if (document.approvalStatus === 'Withdrawn') return false;
    if (document.approvalStatus === 'Approved' || document.approvalStatus === 'Rejected') return false;
    if (document.approvalStatus === 'Pending') return true;
    // Legacy rows still awaiting HR (requiresApproval, no final status yet)
    if (document.requiresApproval && (document.approvalStatus == null || document.approvalStatus === undefined)) {
        return true;
    }
    return false;
};

async function findLegacyEmbeddedDocument(req, documentId, { employeeIdOnly = null } = {}) {
    const orgFilter = addOrganizationFilter(req, {});
    const query = {
        ...orgFilter,
        'documents._id': documentId,
    };
    if (employeeIdOnly) {
        query._id = employeeIdOnly;
    }

    const employee = await Employee.findOne(query)
        .select('name lastName email employeeId department documents')
        .lean();

    if (!employee) return null;

    const embedded = (employee.documents || []).find(
        (d) => d._id && String(d._id) === String(documentId)
    );
    if (!embedded) return null;

    return {
        fileUrl: embedded.filePath,
        fileName: embedded.fileName || embedded.originalName || 'document',
        mimeType: null,
        _legacyEmbedded: true,
        uploadedBy: employee,
    };
}

async function uploadDocumentFileToS3(file, organizationId, employeeId = null) {
    if (!file?.buffer?.length) throw new Error('Uploaded file buffer is empty. Please try uploading again.');
    const ext = path.extname(file.originalname || '').toLowerCase() || '';
    const safeBase = (file.originalname || 'document').replace(ext, '').replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '').slice(0, 60);
    const filename = `${safeBase}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;
    const s3Key = buildS3Key('document', organizationId, filename, employeeId);
    return uploadFile(file.buffer, s3Key, file.mimetype, false);
}

function documentStorageEmployeeId(document) {
    if (document?.relatedTo === 'Employee' && document.relatedId) return document.relatedId;
    if (document?.category === 'Employee' && document.uploadedBy) return document.uploadedBy;
    return null;
}

async function loadLegacyEmployeeDocumentsForHr(req, { searchTrim, category, relatedId = null }) {
    if (category && category !== 'Employee') return [];

    const orgFilter = addOrganizationFilter(req, {});
    const employeeQuery = {
        ...orgFilter,
        'documents.0': { $exists: true },
    };
    if (relatedId) {
        employeeQuery._id = relatedId;
    }

    const employees = await Employee.find(employeeQuery)
        .select('name lastName email employeeId department documents')
        .lean();

    if (!employees.length) return [];

    const employeeIds = employees.map((e) => e._id);
    const canonicalJobDocs = await Document.find({
        ...orgFilter,
        uploadedBy: { $in: employeeIds },
        employeeJobDocumentType: { $exists: true, $ne: null },
        isActive: { $ne: false },
    })
        .select('uploadedBy employeeJobDocumentType')
        .lean();

    const canonicalKeys = new Set(
        canonicalJobDocs.map((d) => `${d.uploadedBy}_${d.employeeJobDocumentType}`)
    );

    const rows = [];
    for (const emp of employees) {
        for (const doc of emp.documents || []) {
            if (!doc?.filePath && !doc?.fileName) continue;
            const typeKey = doc.documentType ? `${emp._id}_${doc.documentType}` : null;
            if (typeKey && canonicalKeys.has(typeKey)) continue;

            const title = doc.fileName || doc.originalName || doc.documentType || 'Document';
            if (searchTrim && !title.toLowerCase().includes(searchTrim.toLowerCase())) continue;

            rows.push({
                _id: doc._id,
                _legacyEmbedded: true,
                name: title,
                fileName: doc.fileName || doc.originalName || 'document',
                fileUrl: doc.filePath,
                fileSize: doc.size || doc.fileSize || 0,
                category: 'Employee',
                type: 'Other',
                uploadedBy: emp,
                relatedId: emp,
                relatedTo: 'Employee',
                createdAt: doc.uploadedAt || new Date(0),
                updatedAt: doc.uploadedAt || new Date(0),
                approvalStatus: 'Approved',
                requiresApproval: false,
                isActive: true,
                version: 1,
                accessLevel: 'Private',
            });
        }
    }
    return rows;
}

/**
 * Upload document (Admin/HR - auto-approved)
 */
export const uploadDocument = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const organizationId = getOrganizationId(req);
    const uploadedBy = req.employee?._id;

    const file = req.file || req.files?.[0];
    if (!file) {
        return res.status(400).json({
            success: false,
            message: 'No file uploaded'
        });
    }

    if (!uploadedBy) {
        return res.status(401).json({
            success: false,
            message: 'HR employee profile required to upload documents'
        });
    }

    const name = (req.body.name && String(req.body.name).trim()) || file.originalname || 'Document';
    const category = req.body.category && DOCUMENT_CATEGORIES.includes(req.body.category)
        ? req.body.category
        : 'Company';
    const type = req.body.type && ['PDF', 'Word', 'Excel', 'Image', 'Video', 'Other'].includes(req.body.type)
        ? req.body.type
        : mimeToDocumentTypeEnum(file.mimetype);

    const validAccessLevels = ['Public', 'Department', 'Role', 'Specific', 'Private'];
    let accessLevel = 'Public';
    let relatedTo = req.body.relatedTo && ['Employee', 'Department', 'Project', 'Policy', 'Course', 'General'].includes(req.body.relatedTo)
        ? req.body.relatedTo
        : 'General';
    let relatedId;
    let relatedToModel;
    let allowedEmployees;

    if (category === 'Employee') {
        const rawTargetEmployeeId = req.body.relatedId || req.body.employeeId;
        if (rawTargetEmployeeId) {
            const targetEmployee = await Employee.findOne(
                addOrganizationFilter(req, { _id: rawTargetEmployeeId })
            )
                .select('_id')
                .lean();
            if (!targetEmployee) {
                return res.status(400).json({
                    success: false,
                    message: 'Selected employee not found in this organization',
                });
            }
            relatedTo = 'Employee';
            relatedId = targetEmployee._id;
            relatedToModel = 'Employee';
            accessLevel = 'Specific';
            allowedEmployees = [targetEmployee._id];
        } else {
            // Without an owner the record cannot be shown to the employee it concerns,
            // and its file cannot live under that employee's storage prefix.
            return res.status(400).json({
                success: false,
                message: 'Select the employee this document belongs to',
            });
        }
    } else if (req.body.accessLevel && validAccessLevels.includes(req.body.accessLevel)) {
        accessLevel = req.body.accessLevel;
    }

    const s3Url = await uploadDocumentFileToS3(file, organizationId, relatedId || null);

    const document = new Document({
        name,
        description: req.body.description != null ? String(req.body.description) : '',
        category,
        type,
        organizationId,
        uploadedBy,
        fileUrl: s3Url,
        fileName: file.originalname || file.name || name,
        fileSize: file.size,
        mimeType: file.mimetype,
        relatedTo,
        ...(relatedId ? { relatedId, relatedToModel } : {}),
        accessLevel,
        ...(allowedEmployees?.length ? { allowedEmployees } : {}),
        requiresApproval: false,
        approvalStatus: 'Approved',
        isActive: true
    });

    await document.save();
    res.status(201).json({ success: true, message: 'Document uploaded successfully', data: document });
});

/**
 * HR issues an experience letter from an employee's offboarding workflow.
 * The file remains in the canonical Document collection and is shared only
 * with the workflow employee.
 */
export const uploadOffboardingExperienceLetter = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const organizationId = getOrganizationId(req);
    const workflow = await OffboardingWorkflow.findOne({
        _id: req.params.id,
        organizationId,
    });
    if (!workflow) {
        return res.status(404).json({ success: false, message: 'Offboarding workflow not found' });
    }

    if (workflow.status === 'Draft') {
        return res.status(409).json({ success: false, message: 'Publish the offboarding workflow before issuing the experience letter.' });
    }

    const file = req.file || req.files?.[0];
    if (!file) {
        return res.status(400).json({ success: false, message: 'Please choose an experience letter file' });
    }

    const uploadedBy = req.employee?._id || workflow.assignedHR;
    if (!uploadedBy) {
        return res.status(400).json({
            success: false,
            message: 'Assign an HR employee before uploading the experience letter',
        });
    }

    const employeeId = workflow.employeeId?._id || workflow.employeeId;
    const s3Url = await uploadDocumentFileToS3(file, organizationId, employeeId);

    const document = new Document({
        organizationId,
        uploadedBy,
        name: 'Experience Letter',
        description: req.body.description != null
            ? String(req.body.description)
            : 'Experience letter issued during employee offboarding',
        category: 'Employee',
        type: mimeToDocumentTypeEnum(file.mimetype),
        fileUrl: s3Url,
        fileName: file.originalname || file.name || 'experience-letter.pdf',
        fileSize: file.size,
        mimeType: file.mimetype,
        relatedTo: 'Employee',
        relatedId: employeeId,
        relatedToModel: 'Employee',
        accessLevel: 'Specific',
        allowedEmployees: [employeeId],
        requiresApproval: false,
        approvalStatus: 'Approved',
        isActive: true,
        tags: ['EXPERIENCE_LETTER', 'OFFBOARDING'],
        metadata: {
            additionalInfo: {
                documentPurpose: 'EXPERIENCE_LETTER',
                offboardingWorkflowId: workflow._id.toString(),
            },
        },
    });
    workflow.experienceLetter = {
        canonicalDocumentId: document._id,
        name: document.name,
        fileName: document.fileName,
        fileUrl: document.fileUrl,
        mimeType: document.mimeType,
        uploadedAt: new Date(),
        uploadedBy,
        status: 'Issued',
    };
    addOffboardingActivity(workflow, {
        action: 'experience_letter_issued',
        description: 'Experience letter uploaded and issued to the employee',
        actor: uploadedBy,
        metadata: { documentId: document._id },
    });
    try {
        await Document.db.transaction(async (session) => {
            await document.save({ session });
            await workflow.save({ session });
            await Document.updateMany(
                {
                    organizationId,
                    relatedTo: 'Employee',
                    relatedId: employeeId,
                    'metadata.additionalInfo.documentPurpose': 'EXPERIENCE_LETTER',
                    isActive: true,
                    _id: { $ne: document._id },
                },
                { $set: { isActive: false } },
                { session },
            );
        });
    } catch (error) {
        // A driver-level unknown commit outcome may already have persisted the file reference.
        if (!error.hasErrorLabel?.('UnknownTransactionCommitResult')) {
            await deleteFile(s3Url).catch(cleanupError => logger.warn('Unused experience letter cleanup failed', {
                workflowId: workflow._id, error: cleanupError.message,
            }));
        }
        throw error;
    }

    // Recalculate only after committing the replacement and retiring the previous letter.
    try {
        await saveOffboardingWorkflow(workflow, organizationId, { actor: uploadedBy });
    } catch (error) {
        logger.warn('Experience letter saved; offboarding progress will be refreshed by automation', {
            workflowId: workflow._id, error: error.message,
        });
    }
    notify({
        type: 'offboarding_experience_letter_issued',
        organizationId,
        data: { workflow, document },
    }).catch((error) => {
        logger.error('Experience letter notification failed', {
            workflowId: workflow._id,
            error: error.message,
        });
    });

    res.status(201).json({
        success: true,
        message: 'Experience letter uploaded successfully',
        data: workflow,
    });
});

/**
 * Employee uploads document (requires HR approval)
 */
export const uploadEmployeeDocument = asyncHandler(async (req, res) => {
    const organizationId = getOrganizationId(req);
    const uploadedBy = req.employee?._id;

    if (!uploadedBy) {
        return res.status(401).json({
            success: false,
            message: 'Employee authentication required'
        });
    }

    const file = req.file || req.files?.[0];
    if (!file) {
        return res.status(400).json({
            success: false,
            message: 'No file uploaded'
        });
    }

    try {
        const document = await createEmployeeJobOrGenericDocument({
            organizationId,
            employeeId: uploadedBy,
            file,
            body: req.body,
        });
        synchronizeEmployeeOnboardingDocuments(document);

        await notify({
            type: 'lifecycle_document_uploaded',
            organizationId,
            data: { document, employeeId: uploadedBy },
        }).catch(() => {});

        res.status(201).json({
            success: true,
            message: 'Document uploaded successfully. Pending HR approval.',
            data: document
        });
    } catch (err) {
        return res.status(400).json({ success: false, message: err.message || 'Failed to save document' });
    }
});

/**
 * Get documents with proper access control
 */
export const getDocuments = asyncHandler(async (req, res) => {
    const { category, relatedTo, relatedId, approvalStatus, page = 1, limit = 20, search, accessBuckets } = req.query;

    const query = addOrganizationFilter(req, {});

    const docCtx = await loadEmployeeDocumentContext(req);

    if (docCtx.isHr) {
        // HR staff — all employee documents
        if (approvalStatus) {
            query.approvalStatus = approvalStatus;
        }
    } else if (query.organizationId && docCtx.employeeId && docCtx.employee) {
        // Employee — own docs + HR policies only
        query.$and = [buildEmployeeDocumentQuery(docCtx.employeeId, docCtx.employee)];
    } else {
        return res.status(403).json({
            success: false,
            message: 'Only HR can view all employee documents',
            code: 'HR_ONLY',
        });
    }

    if (category) query.category = category;
    if (relatedTo) query.relatedTo = relatedTo;
    // Employee-wise filter: owned by, uploaded by (employee category), or explicitly shared with them.
    if (relatedId) {
        const ownershipFilter = {
            $or: [
                { relatedId },
                { uploadedBy: relatedId, category: 'Employee' },
                { allowedEmployees: relatedId },
            ],
        };
        query.$and = Array.isArray(query.$and) ? [...query.$and, ownershipFilter] : [ownershipFilter];
    }

    // Employees: hide inactive unless HR. HR sees everything (pending, approved, rejected, superseded).
    if (!docCtx.isHr) {
        if (!approvalStatus || approvalStatus !== 'Pending') {
            query.isActive = { $ne: false };
        }
    }

    const searchTrim = typeof search === 'string' ? search.trim() : '';
    if (searchTrim) {
        const escaped = searchTrim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        query.name = { $regex: escaped, $options: 'i' };
    }

    if (accessBuckets != null && String(accessBuckets).length) {
        const buckets = String(accessBuckets).split(',').map((s) => s.trim()).filter(Boolean);
        const bucketConditions = [];
        if (buckets.includes('public')) bucketConditions.push({ accessLevel: 'Public' });
        if (buckets.includes('confidential')) bucketConditions.push({ accessLevel: 'Private' });
        if (buckets.includes('restricted')) {
            bucketConditions.push({ accessLevel: { $in: ['Department', 'Role', 'Specific'] } });
        }
        if (bucketConditions.length > 0) {
            const bucketFilter = bucketConditions.length === 1
                ? bucketConditions[0]
                : { $or: bucketConditions };
            query.$and = Array.isArray(query.$and) ? [...query.$and, bucketFilter] : [bucketFilter];
        }
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));

    const skip = (pageNum - 1) * limitNum;

    let documents;
    let total;

    if (docCtx.isHr) {
        const documentsFromDb = await Document.find(query)
            .populate('uploadedBy', 'name lastName email employeeId department')
            .populate({
                path: 'relatedId',
                select: 'name lastName email employeeId department',
            })
            .populate('approvedBy', 'name lastName email')
            .populate('allowedEmployees', 'name email employeeId')
            .populate('allowedRoles', 'name')
            .sort({ createdAt: -1 })
            .lean();

        const legacyRows = await loadLegacyEmployeeDocumentsForHr(req, {
            searchTrim,
            category,
            relatedId: relatedId || null,
        });

        const combined = [...documentsFromDb, ...legacyRows].sort(
            (a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
        );

        total = combined.length;
        documents = combined.slice(skip, skip + limitNum);
    } else {
        documents = await Document.find(query)
            .populate('uploadedBy', 'name lastName email employeeId department')
            .populate({
                path: 'relatedId',
                select: 'name lastName email employeeId department',
            })
            .populate('approvedBy', 'name lastName email')
            .populate('allowedEmployees', 'name email employeeId')
            .populate('allowedRoles', 'name')
            .sort({ createdAt: -1 })
            .skip(skip)
            .limit(limitNum);

        total = await Document.countDocuments(query);
    }

    res.json({
        success: true,
        data: documents,
        pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            pages: Math.ceil(total / limitNum) || 0
        }
    });
});

/**
 * Download a document file (authenticated — avoids direct /uploads URLs that nginx may not proxy).
 */
export const downloadDocumentById = asyncHandler(async (req, res) => {
    const { id } = req.params;
    const organizationId = getOrganizationId(req);
    const docCtx = await loadEmployeeDocumentContext(req);
    const isHr = docCtx.isHr;
    const versionParam = req.query.version != null ? parseInt(String(req.query.version), 10) : null;
    const inline = req.query.inline === '1' || req.query.inline === 'true';

    const baseQuery = addOrganizationFilter(req, { _id: id });

    let document;
    let legacyDoc = null;

    if (isHr) {
        document = await Document.findOne(baseQuery).lean();
        if (!document) {
            document = await Document.findOne({ _id: id }).lean();
            if (
                document?.organizationId &&
                organizationId &&
                String(document.organizationId) !== String(organizationId)
            ) {
                document = null;
            }
        }
        if (!document) {
            legacyDoc = await findLegacyEmbeddedDocument(req, id);
        }
    } else if (baseQuery.organizationId && docCtx.employeeId && docCtx.employee) {
        document = await Document.findOne({
            ...baseQuery,
            ...buildEmployeeDownloadQuery(docCtx.employeeId, docCtx.employee),
        }).lean();
        if (!document) {
            legacyDoc = await findLegacyEmbeddedDocument(req, id, {
                employeeIdOnly: docCtx.employeeId,
            });
        }
    } else {
        return res.status(403).json({
            success: false,
            message: 'You do not have permission to download this document',
            code: 'FORBIDDEN',
        });
    }

    if (!document && !legacyDoc) {
        return res.status(404).json({
            success: false,
            message: 'Document not found',
        });
    }

    let fileUrl = document?.fileUrl || legacyDoc?.fileUrl;
    let downloadName = document?.fileName || legacyDoc?.fileName || 'document';
    let mimeType = document?.mimeType || legacyDoc?.mimeType || null;

    if (document && versionParam != null && !Number.isNaN(versionParam)) {
        if (versionParam === document.version) {
            fileUrl = document.fileUrl;
            downloadName = document.fileName || downloadName;
            mimeType = document.mimeType || mimeType;
        } else {
            const previous = (document.previousVersions || []).find((v) => v.version === versionParam);
            if (!previous) return res.status(404).json({ success: false, message: 'Document version not found' });
            fileUrl = previous.fileUrl;
            downloadName = previous.fileName || downloadName;
            mimeType = previous.mimeType || mimeType;
        }
    }

    if (!fileUrl) return res.status(404).json({ success: false, message: 'File not found' });

    return sendDocumentFile(res, { fileUrl, downloadName, mimeType, inline });
});

/**
 * Request document
 */
export const requestDocument = asyncHandler(async (req, res) => {
    const organizationId = getOrganizationId(req);
    const requestedBy = req.employee?._id || req.user?._id;

    const documentRequest = new DocumentRequest({
        ...req.body,
        organizationId,
        requestedBy
    });

    await documentRequest.save();

    res.status(201).json({
        success: true,
        message: 'Document request created successfully',
        data: documentRequest
    });
});

/**
 * Get document requests
 */
export const getDocumentRequests = asyncHandler(async (req, res) => {
    const organizationId = getOrganizationId(req);
    const { requestedBy, status, page = 1, limit = 20 } = req.query;

    const query = addOrganizationFilter(req, {});

    if (requestedBy) query.requestedBy = requestedBy;
    if (status) query.status = status;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const requests = await DocumentRequest.find(query)
        .populate('requestedBy', 'name email')
        .populate('assignedTo', 'name email')
        .populate('document')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await DocumentRequest.countDocuments(query);

    res.json({
        success: true,
        data: requests,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / parseInt(limit))
        }
    });
});

/**
 * Approve document (HR only)
 */
export const approveDocument = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const { id } = req.params;
    const organizationId = getOrganizationId(req);
    const approvedBy = req.employee?._id || req.user?._id;

    const document = await Document.findOne({
        _id: id,
        organizationId
    });

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found'
        });
    }

    if (document.approvalStatus !== 'Pending') {
        return res.status(409).json({ success: false, message: 'This document is no longer pending.' });
    }
    document.approvalStatus = 'Approved';
    document.decisionByName = decisionActorName(req);
    document.approvedBy = approvedBy;
    document.approvedAt = new Date();
    document.isActive = true;
    document.verificationStatus = 'Approved';
    document.verifiedBy = approvedBy;
    document.verifiedAt = new Date();
    document.verificationHistory = document.verificationHistory || [];
    document.verificationHistory.push({ status: 'Approved', verifiedBy: approvedBy, verifiedAt: new Date() });

    document.$where = { approvalStatus: 'Pending' };
    try {
        await document.save();
    } catch (error) {
        if (!['DocumentNotFoundError', 'VersionError'].includes(error.name)) throw error;
        return res.status(409).json({ success: false, message: 'This document is no longer pending.' });
    }
    synchronizeEmployeeOnboardingDocuments(document);

    await notify({
        type: 'lifecycle_document_approved',
        organizationId,
        data: { document, employeeId: document.uploadedBy },
    }).catch(() => {});

    res.json({
        success: true,
        message: 'Document approved successfully',
        data: document
    });
});

/**
 * Reject document (HR only)
 */
export const rejectDocument = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const { id } = req.params;
    const organizationId = getOrganizationId(req);
    const { rejectionReason } = req.body;
    const rejectedBy = req.employee?._id || req.user?._id;

    const document = await Document.findOne({
        _id: id,
        organizationId
    });

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found'
        });
    }

    if (document.approvalStatus !== 'Pending') {
        return res.status(409).json({ success: false, message: 'This document is no longer pending.' });
    }
    document.decisionByName = decisionActorName(req);
    document.approvalStatus = 'Rejected';
    document.approvedBy = rejectedBy;
    document.approvedAt = new Date();
    document.rejectionReason = rejectionReason;
    document.isActive = false;
    document.verificationStatus = 'Rejected';
    document.verifiedBy = rejectedBy;
    document.verifiedAt = new Date();
    document.verificationRemarks = rejectionReason;
    document.verificationHistory = document.verificationHistory || [];
    document.verificationHistory.push({ status: 'Rejected', verifiedBy: rejectedBy, verifiedAt: new Date(), remarks: rejectionReason });

    document.$where = { approvalStatus: 'Pending' };
    try {
        await document.save();
    } catch (error) {
        if (!['DocumentNotFoundError', 'VersionError'].includes(error.name)) throw error;
        return res.status(409).json({ success: false, message: 'This document is no longer pending.' });
    }
    synchronizeEmployeeOnboardingDocuments(document);

    await notify({
        type: 'lifecycle_document_rejected',
        organizationId,
        data: { document, employeeId: document.uploadedBy, rejectionReason },
    }).catch(() => {});

    if (document.requiresApproval) {
        await AuditLog.create({
            organizationId,
            action: 'Reject',
            entityType: 'Document',
            entityId: document._id,
            employeeId: req.employee?._id,
            userId: req.user?._id,
            metadata: { decisionByName: document.decisionByName, decidedAt: document.verifiedAt },
        });
        await Document.deleteOne({ _id: document._id, organizationId, approvalStatus: 'Rejected' });
        return res.json({ success: true, message: 'Document rejected and removed successfully' });
    }

    res.json({
        success: true,
        message: 'Document rejected successfully',
        data: document
    });
});

/**
 * Get documents pending approval
 */
export const getPendingDocuments = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const organizationId = getOrganizationId(req);
    const { page = 1, limit = 20 } = req.query;

    const query = addOrganizationFilter(req, {
        approvalStatus: 'Pending',
        requiresApproval: true,
        isActive: { $ne: false },
    });

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const documents = await Document.find(query)
        .populate('uploadedBy', 'name lastName email employeeId department assignedHrId')
        .populate({
            path: 'relatedId',
            select: 'name lastName email employeeId department assignedHrId',
        })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await Document.countDocuments(query);

    res.json({
        success: true,
        data: await attachAssignedHr(documents, organizationId, 'uploadedBy'),
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / parseInt(limit))
        }
    });
});

/**
 * Upload new version of document
 */
export const uploadDocumentVersion = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const { id } = req.params;
    const organizationId = getOrganizationId(req);
    const uploadedBy = req.user?._id || req.employee?._id;

    const document = await Document.findOne({
        _id: id,
        organizationId
    });

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found'
        });
    }

    const file = req.file || req.files?.[0];
    if (!file) {
        return res.status(400).json({
            success: false,
            message: 'No file uploaded'
        });
    }

    // Save current version to previousVersions
    if (!document.previousVersions) {
        document.previousVersions = [];
    }

    document.previousVersions.push({
        fileUrl: document.fileUrl,
        fileName: document.fileName,
        version: document.version,
        uploadedAt: document.updatedAt || document.createdAt,
        uploadedBy: document.uploadedBy
    });

    // Delete old file from S3 and upload new version
    if (document.fileUrl) await deleteFile(document.fileUrl);
    const newS3Url = await uploadDocumentFileToS3(file, organizationId, documentStorageEmployeeId(document));

    document.fileUrl = newS3Url;
    document.fileName = file.originalname || file.name;
    document.fileSize = file.size;
    document.mimeType = file.mimetype;
    document.version = (document.version || 1) + 1;
    document.uploadedBy = uploadedBy;

    await document.save();
    synchronizeEmployeeOnboardingDocuments(document);

    res.json({
        success: true,
        message: 'Document version uploaded successfully',
        data: document
    });
});

/**
 * Get document version history
 */
export const getDocumentVersions = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const { id } = req.params;
    const organizationId = getOrganizationId(req);

    const document = await Document.findOne({
        _id: id,
        organizationId
    }).populate('uploadedBy', 'name lastName email')
      .populate('previousVersions.uploadedBy', 'name lastName email');

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found'
        });
    }

    const versions = [
        {
            version: document.version,
            fileUrl: document.fileUrl,
            fileName: document.fileName,
            uploadedAt: document.updatedAt || document.createdAt,
            uploadedBy: document.uploadedBy,
            isCurrent: true
        },
        ...(document.previousVersions || []).map(v => ({
            ...v,
            isCurrent: false
        }))
    ].sort((a, b) => b.version - a.version);

    res.json({
        success: true,
        data: {
            document: {
                _id: document._id,
                name: document.name,
                description: document.description
            },
            versions
        }
    });
});

/**
 * Share document with employees, departments, or roles
 */
export const shareDocument = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const { id } = req.params;
    const organizationId = getOrganizationId(req);
    const { 
        accessLevel, 
        allowedEmployees, 
        allowedDepartments, 
        allowedRoles 
    } = req.body;

    // Validate access level
    const validAccessLevels = ['Public', 'Department', 'Role', 'Specific', 'Private'];
    if (accessLevel && !validAccessLevels.includes(accessLevel)) {
        return res.status(400).json({
            success: false,
            message: `Invalid access level. Must be one of: ${validAccessLevels.join(', ')}`
        });
    }

    const document = await Document.findOne({
        _id: id,
        organizationId
    });

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found'
        });
    }

    // HR-only route (middleware + assertHrDocumentAccess)
    const userId = req.user?._id || req.employee?._id;
    const isUploader = document.uploadedBy?.toString() === userId?.toString();

    if (!isUploader) {
        return res.status(403).json({
            success: false,
            message: 'You do not have permission to share this document'
        });
    }

    // Validate employees exist and belong to same organization
    if (allowedEmployees && Array.isArray(allowedEmployees)) {
        const employees = await Employee.find({
            _id: { $in: allowedEmployees },
            organizationId
        }).select('_id').lean();

        if (employees.length !== allowedEmployees.length) {
            return res.status(400).json({
                success: false,
                message: 'Some employee IDs are invalid or do not belong to this organization'
            });
        }
    }

    // Update document sharing settings
    if (accessLevel) {
        document.accessLevel = accessLevel;
    }

    if (allowedEmployees !== undefined) {
        document.allowedEmployees = Array.isArray(allowedEmployees) ? allowedEmployees : [];
    }

    if (allowedDepartments !== undefined) {
        document.allowedDepartments = Array.isArray(allowedDepartments) ? allowedDepartments : [];
    }

    if (allowedRoles !== undefined) {
        document.allowedRoles = Array.isArray(allowedRoles) ? allowedRoles : [];
    }

    await document.save();

    // Populate for response
    await document.populate('allowedEmployees', 'name email employeeId');
    await document.populate('allowedRoles', 'name');

    logger.info('Document shared', {
        documentId: id,
        accessLevel: document.accessLevel,
        organizationId
    });

    res.json({
        success: true,
        message: 'Document sharing settings updated successfully',
        data: document
    });
});

/**
 * Get shared documents for current employee
 */
export const getSharedDocuments = asyncHandler(async (req, res) => {
    const organizationId = getOrganizationId(req);
    const employeeId = req.employee?._id;

    if (!employeeId) {
        return res.status(401).json({
            success: false,
            message: 'Employee authentication required'
        });
    }

    const { category, page = 1, limit = 20 } = req.query;

    // Get employee details
    const employee = await Employee.findById(employeeId)
        .select('department assignedRole functionalRoles')
        .populate('assignedRole', '_id')
        .lean();

    if (!employee) {
        return res.status(404).json({
            success: false,
            message: 'Employee not found'
        });
    }

    // Build query for shared documents (excluding own documents)
    const query = {
        organizationId,
        isActive: true,
        approvalStatus: { $in: ['Approved', null] },
        uploadedBy: { $ne: employeeId },
        $or: [
            {
                requiresApproval: false,
                approvalStatus: { $in: ['Approved', null] },
                accessLevel: 'Public',
                category: { $ne: 'Employee' },
                'metadata.additionalInfo.documentPurpose': { $ne: 'EXPERIENCE_LETTER' },
            },
            {
                accessLevel: 'Department',
                allowedDepartments: { $in: [employee.department] },
            },
            {
                accessLevel: 'Role',
                allowedRoles: employee.assignedRole?._id || { $exists: false },
            },
            {
                accessLevel: 'Specific',
                allowedEmployees: employeeId,
            },
        ],
    };

    if (category) query.category = category;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const documents = await Document.find(query)
        .populate('uploadedBy', 'name lastName email employeeId department')
        .populate('allowedEmployees', 'name email employeeId')
        .populate('allowedRoles', 'name')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await Document.countDocuments(query);

    res.json({
        success: true,
        data: documents,
        pagination: {
            page: parseInt(page),
            limit: parseInt(limit),
            total,
            pages: Math.ceil(total / parseInt(limit))
        }
    });
});

/**
 * Employee — list only documents uploaded by the current user.
 */
export const getMyDocuments = asyncHandler(async (req, res) => {
    const employeeId = req.employee?._id;
    if (!employeeId) {
        return res.status(401).json({
            success: false,
            message: 'Employee authentication required',
        });
    }

    const { page = 1, limit = 50, search } = req.query;
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const skip = (pageNum - 1) * limitNum;

    // Include Rejected (isActive false) so profile Job Details can show reason + re-upload
    const query = addOrganizationFilter(req, {
        uploadedBy: employeeId,
        $or: [
            { isActive: { $ne: false } },
            { approvalStatus: 'Rejected' },
        ],
    });

    const searchTrim = typeof search === 'string' ? search.trim() : '';
    if (searchTrim) {
        query.$or = [
            { name: { $regex: searchTrim, $options: 'i' } },
            { fileName: { $regex: searchTrim, $options: 'i' } },
            { description: { $regex: searchTrim, $options: 'i' } },
        ];
    }

    const documents = await Document.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limitNum)
        .lean();

    const total = await Document.countDocuments(query);

    res.json({
        success: true,
        data: documents,
        pagination: {
            page: pageNum,
            limit: limitNum,
            total,
            pages: Math.ceil(total / limitNum) || 0,
        },
    });
});

/**
 * Employee — update own document metadata (name, description, category).
 */
export const updateMyDocument = asyncHandler(async (req, res) => {
    const document = await findOwnDocument(req, res, req.params.id);
    if (!document) return;

    const { name, description, category } = req.body;

    if (name != null && String(name).trim()) {
        document.name = String(name).trim();
    }
    if (description !== undefined) {
        document.description = String(description);
    }
    if (category && EMPLOYEE_UPLOAD_CATEGORIES.includes(category)) {
        document.category = category;
    }

    await document.save();
    synchronizeEmployeeOnboardingDocuments(document);

    res.json({
        success: true,
        message: 'Document updated successfully',
        data: document,
    });
});

/**
 * Employee — replace file on an own document (re-submits for HR approval when required).
 */
export const replaceMyDocumentFile = asyncHandler(async (req, res) => {
    const document = await findOwnDocument(req, res, req.params.id);
    if (!document) return;

    const file = req.file || req.files?.[0];
    if (!file) {
        return res.status(400).json({
            success: false,
            message: 'No file uploaded',
        });
    }

    const organizationId = getOrganizationId(req);
    if (document.fileUrl) await deleteFile(document.fileUrl);
    const replacedS3Url = await uploadDocumentFileToS3(
        file,
        organizationId,
        documentStorageEmployeeId(document) || req.employee?._id
    );

    document.fileUrl = replacedS3Url;
    document.fileName = file.originalname || file.name || document.fileName;
    document.fileSize = file.size;
    document.mimeType = file.mimetype;
    document.type = mimeToDocumentTypeEnum(file.mimetype);

    if (document.requiresApproval) {
        document.approvalStatus = 'Pending';
        document.approvedBy = undefined;
        document.approvedAt = undefined;
        document.rejectionReason = undefined;
    }

    await document.save();
    synchronizeEmployeeOnboardingDocuments(document);

    res.json({
        success: true,
        message: document.requiresApproval
            ? 'Document updated and sent for HR approval'
            : 'Document file updated successfully',
        data: document,
    });
});

/**
 * Employee — soft-delete own document only while approvalStatus is Pending.
 * After HR approval/rejection, only HR/Admin may delete (deleteDocumentByHr).
 */
export const deleteMyDocument = asyncHandler(async (req, res) => {
    const employeeId = req.employee?._id;
    if (!employeeId) {
        return res.status(401).json({
            success: false,
            message: 'Employee authentication required',
        });
    }

    const document = await Document.findOne(
        addOrganizationFilter(req, {
            _id: req.params.id,
            uploadedBy: employeeId,
        })
    );

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found or you do not have access',
        });
    }

    if (!employeeMayDeleteOwnDocument(document)) {
        return res.status(403).json({
            success: false,
            message: 'You can only delete documents that are still pending HR approval. Approved or rejected documents cannot be removed.',
            code: 'DOCUMENT_NOT_DELETABLE',
        });
    }

    document.isActive = false;
    document.approvalStatus = 'Withdrawn';
    document.rejectionReason = 'Removed by employee';
    await document.save();
    synchronizeEmployeeOnboardingDocuments(document);

    res.json({
        success: true,
        message: 'Document deleted successfully',
    });
});

/**
 * HR/Admin — soft-delete any document (own or any employee's).
 */
export const deleteDocumentByHr = asyncHandler(async (req, res) => {
    if (!(await assertHrDocumentAccess(req, res))) return;

    const { id } = req.params;
    const organizationId = getOrganizationId(req);
    const deletedBy = req.employee?._id || req.user?._id;

    const document = await Document.findOne({
        _id: id,
        organizationId,
    });

    if (!document) {
        return res.status(404).json({
            success: false,
            message: 'Document not found',
        });
    }

    document.isActive = false;
    document.approvalStatus = 'Withdrawn';
    document.rejectionReason = `Deleted by HR/Admin`;
    if (deletedBy) {
        document.approvedBy = deletedBy;
        document.approvedAt = new Date();
    }

    await document.save();
    synchronizeEmployeeOnboardingDocuments(document);

    logger.info('Document deleted by HR', {
        documentId: id,
        deletedBy,
        organizationId,
    });

    res.json({
        success: true,
        message: 'Document deleted successfully',
    });
});

