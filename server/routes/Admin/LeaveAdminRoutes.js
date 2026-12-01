import express from "express";
import { requireFeature } from '../../middlewares/tenantMiddleware.js';
import { SAAS_FEATURES } from '../../constants/saasFeatures.js';
import { getAllLeaves, getLeaveStatistics, updateLeaveStatus, downloadLeaveDocument } from "../../controllers/leave/leaveAdminController.js";
import isAdminAuthenticated from "../../middlewares/isAdminAuthenticated.js";
import isAdminOrManagerOrHRAuthenticated from "../../middlewares/isAdminOrManagerOrHRAuthenticated.js";
import { leaveLimiter } from "../../middlewares/endpointRateLimiters.js";
import { writeLimiter, readLimiter } from "../../middlewares/rateLimiter.js";

import { managerHrOrExecutiveGate } from '../../middlewares/requirePermission.js';
import { allowReportingDecision } from '../../helpers/reportingApprovals.js';

const router = express.Router();

router.use(requireFeature(SAAS_FEATURES.LEAVE));
 
// Get all leaves - with rate limiting
// Allow HR and Managers to access this endpoint for managing leave requests
// Managers will see leaves for their department only
router.route("/get-all-leaves")
    .get(isAdminOrManagerOrHRAuthenticated, leaveLimiter, getAllLeaves);

// Update leave status - write operation with stricter limits
// Managers approve their team; HR can approve as fallback.
// Leave raised by HR staff is narrowed to the org admin in the controller.
router.route("/update-leave-status/:id")
    .put(managerHrOrExecutiveGate(allowReportingDecision('leave')), writeLimiter, updateLeaveStatus);

router.route("/:id/document/download")
    .get(isAdminOrManagerOrHRAuthenticated, readLimiter, downloadLeaveDocument);

// Get leave statistics - moderate rate limiting
router.route("/get-leave-statistics/:employeeId")
    .get(isAdminAuthenticated, leaveLimiter, getLeaveStatistics);




export default router;