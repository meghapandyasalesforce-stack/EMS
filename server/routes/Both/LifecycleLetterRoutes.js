import express from 'express';
import { requireFeature } from '../../middlewares/tenantMiddleware.js';
import { SAAS_FEATURES } from '../../constants/saasFeatures.js';
import {
    listMyLetters,
    viewLetterHandler,
    acknowledgeLetterHandler,
} from '../../controllers/lifecycle/lifecycleLetterController.js';
import isAuthenticatedBoth from '../../middlewares/isAuthenticatedBoth.js';
import { readLimiter, writeLimiter } from '../../middlewares/rateLimiter.js';

const router = express.Router();

router.use(requireFeature(SAAS_FEATURES.LIFECYCLE));

router.route('/letters/mine')
    .get(isAuthenticatedBoth, readLimiter, listMyLetters);

router.route('/letters/:id/view')
    .post(isAuthenticatedBoth, writeLimiter, viewLetterHandler);

router.route('/letters/:id/acknowledge')
    .post(isAuthenticatedBoth, writeLimiter, acknowledgeLetterHandler);

export default router;
