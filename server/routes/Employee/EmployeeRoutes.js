import express from 'express';
import { getEmployees, getCurrentEmployee, getMyPendingApprovalCounts, getMyPendingApprovals, getMyApprovalHistory } from '../../controllers/employee/employeeController.js';
import { requireActiveSubscription, requireTenantContext } from '../../middlewares/tenantMiddleware.js';
import isAuthenticated from '../../middlewares/isAuthenticated.js';
import { employeeListLimiter } from '../../middlewares/endpointRateLimiters.js';

const router = express.Router();

// Get employees (accessible to current employee based on role)
// Managers/Directors see their department, regular employees see only themselves
router.route('/')
    .get(isAuthenticated, employeeListLimiter, getEmployees);

// Get current employee's own information
router.route('/me')
    .get(isAuthenticated, getCurrentEmployee);

router.get('/pending-approvals/history', isAuthenticated, requireTenantContext, requireActiveSubscription, getMyApprovalHistory);
router.get('/pending-approvals/counts', isAuthenticated, requireTenantContext, requireActiveSubscription, getMyPendingApprovalCounts);
router.get('/pending-approvals', isAuthenticated, requireTenantContext, requireActiveSubscription, getMyPendingApprovals);

export default router;

