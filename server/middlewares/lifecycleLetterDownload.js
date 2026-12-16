import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attachAuthContext } from './requirePermission.js';
import { getOrganizationId } from '../helpers/organizationHelper.js';
import { LifecycleGeneratedLetter } from '../models/lifecycleGap.model.js';
import { PRIVATE_LIFECYCLE_LETTERS_DIR } from '../helpers/lifecycleLetterPdf.js';
import { canReadLifecycleLetter } from '../services/lifecycleLetterService.js';

const legacyRoot = fileURLToPath(new URL('../uploads/lifecycle-letters/', import.meta.url));

export function lifecycleLetterDownload(req, res, next) {
    let pathname;
    try {
        pathname = path.posix.normalize(decodeURIComponent(req.path));
    } catch {
        return res.sendStatus(400);
    }
    const parts = pathname.split('/').filter(Boolean);
    const [directory, organizationId, filename] = parts;
    const privateLetter = directory === 'private-lifecycle-letters';
    // The shared legacy directory also contains recruitment and statutory PDFs.
    const legacyLetter = directory === 'lifecycle-letters' && /^[a-z_-]+-\d{13}\.pdf$/i.test(filename || '');
    if (!privateLetter && !legacyLetter) return next();
    if (parts.length !== 3 || !/^[a-f0-9]{24}$/i.test(organizationId || '')
        || !/^[a-z0-9_-]+\.pdf$/i.test(filename || '')) return res.sendStatus(404);
    if (!['GET', 'HEAD'].includes(req.method)) return res.sendStatus(405);

    return attachAuthContext(req, res, async () => {
        try {
            if (String(getOrganizationId(req)) !== organizationId) return res.sendStatus(404);
            const letter = await LifecycleGeneratedLetter.findOne({
                organizationId,
                pdfUrl: `/uploads/${directory}/${organizationId}/${filename}`,
            }).select('employeeId status sentAt').lean();
            const auth = req.authContext;
            if (!canReadLifecycleLetter(letter, {
                employeeId: req.employee?._id || req.user?.employeeId,
                canManage: auth?.isOrgOwner || auth?.isHrManager || auth?.isHrExecutive,
            })) return res.sendStatus(404);

            res.setHeader('Cache-Control', 'private, no-store');
            return res.sendFile(path.join(organizationId, filename), {
                root: privateLetter ? PRIVATE_LIFECYCLE_LETTERS_DIR : legacyRoot,
                cacheControl: false,
            }, error => {
                if (error && !res.headersSent) {
                    if (error.status === 404) res.sendStatus(404);
                    else next(error);
                }
            });
        } catch (error) {
            return next(error);
        }
    });
}
