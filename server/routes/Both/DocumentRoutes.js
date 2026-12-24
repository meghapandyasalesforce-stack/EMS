import express from 'express';
import { requireFeature } from '../../middlewares/tenantMiddleware.js';
import { SAAS_FEATURES } from '../../constants/saasFeatures.js';
import {
    getDocuments,
    downloadDocumentById,
    requestDocument,
    getDocumentRequests,
    uploadEmployeeDocument,
    getSharedDocuments,
    shareDocument,
    getMyDocuments,
    updateMyDocument,
    replaceMyDocumentFile,
    deleteMyDocument,
} from '../../controllers/document/documentController.js';
import { extractToken } from '../../middlewares/authHelpers.js';
import { isAuthenticatedBoth } from '../../middlewares/isAuthenticatedBoth.js';
import isAuthenticated from '../../middlewares/isAuthenticated.js';
import { writeLimiter, readLimiter } from '../../middlewares/rateLimiter.js';
import { upload } from '../../controllers/fileUpload/uploadConfigController.js';

const router = express.Router();

const requireDocuments = requireFeature(SAAS_FEATURES.DOCUMENTS);

router.get('/:id/download', (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    if (!extractToken(req)) {
        if (req.method === 'GET' && req.get('Sec-Fetch-Mode') === 'navigate'
            && /^[a-f0-9]{24}$/i.test(req.params.id)) {
            const query = new URLSearchParams();
            if (req.query.inline === '1' || req.query.inline === 'true') query.set('inline', '1');
            if (/^\d+$/.test(req.query.version ?? '')) query.set('version', req.query.version);
            return res.redirect(303, `/document-access/${req.params.id}?${query}`);
        }
        return res.status(401).json({
            success: false,
            message: 'Sign in to EMS to access this document.',
            code: 'NO_TOKEN',
        });
    }
    return next();
}, isAuthenticatedBoth, requireDocuments, readLimiter, downloadDocumentById);

router.use(requireDocuments);

// Documents (route is already mounted at /api/v1/both/documents, so use / here)
router.route('/')
    .get(isAuthenticatedBoth, readLimiter, getDocuments);

// Employee — own uploads only
router.route('/mine')
    .get(isAuthenticated, readLimiter, getMyDocuments);

// Get shared documents (for employees)
router.route('/shared')
    .get(isAuthenticated, readLimiter, getSharedDocuments);

// Employee uploads document (requires approval)
router.route('/upload')
    .post(isAuthenticated, (req, res, next) => {
        upload(req, res, (err) => {
            if (err) {
                return res.status(400).json({ success: false, message: err.message });
            }
            next();
        });
    }, writeLimiter, uploadEmployeeDocument);

// Employee — replace file on own document
router.route('/:id/replace')
    .put(isAuthenticated, (req, res, next) => {
        upload(req, res, (err) => {
            if (err) {
                return res.status(400).json({ success: false, message: err.message });
            }
            next();
        });
    }, writeLimiter, replaceMyDocumentFile);

// Employee — update metadata or delete own document
router.route('/:id')
    .patch(isAuthenticated, writeLimiter, updateMyDocument)
    .delete(isAuthenticated, writeLimiter, deleteMyDocument);

// Share document (employees can share their own documents)
router.route('/:id/share')
    .post(isAuthenticated, writeLimiter, shareDocument);

// Document Requests
router.route('/document-requests')
    .post(isAuthenticatedBoth, writeLimiter, requestDocument)
    .get(isAuthenticatedBoth, readLimiter, getDocumentRequests);

export default router;

