import CompOff from '../models/compOff.model.js';
import Leave from '../models/leave.model.js';
import WfhRequest from '../models/wfhRequest.model.js';
import { parseLocalDate, toDateKey } from './wfhCalendarHelper.js';

export async function findEmployeeDayRequestConflict({ organizationId, employeeId, startDate, endDate = startDate }) {
    const from = toDateKey(startDate);
    const to = toDateKey(endDate);
    if (!from || !to || from > to) return null;

    const utcStart = new Date(`${from}T00:00:00.000Z`);
    const utcEnd = new Date(`${to}T23:59:59.999Z`);
    const localStart = parseLocalDate(from);
    const localEnd = parseLocalDate(to);
    localEnd.setHours(23, 59, 59, 999);
    const active = { $in: ['pending', 'approved'] };

    const [leave, wfh, compOff] = await Promise.all([
        Leave.findOne({
            organizationId, employee: employeeId, status: active,
            startDate: { $lte: utcEnd }, endDate: { $gte: utcStart },
        }).select('leaveType').lean(),
        WfhRequest.exists({
            organizationId, employeeId, status: { $in: ['pending', 'submitted', 'approved'] },
            wfhDate: { $lte: localEnd },
            $or: [
                { wfhDateTo: { $gte: localStart } },
                { wfhDateTo: null, wfhDate: { $gte: localStart } },
            ],
        }),
        CompOff.exists({
            organizationId, employeeId, status: active,
            $or: [
                { workDateKey: { $gte: from, $lte: to } },
                { workDateKey: { $in: [null, ''] }, date: { $gte: utcStart, $lte: utcEnd } },
            ],
        }),
    ]);

    if (leave) return leave.leaveType === 'compensatory' ? 'Comp-Off leave' : 'Leave';
    if (wfh) return 'WFH';
    if (compOff) return 'Comp-Off';
    return null;
}

export async function checkEmployeeDayRequest(req, res, { organizationId, employeeId, startDate, endDate }) {
    const conflict = await findEmployeeDayRequestConflict({ organizationId, employeeId, startDate, endDate });
    if (conflict) {
        res.status(409).json({
            success: false,
            code: 'EMPLOYEE_DAY_REQUEST_CONFLICT',
            message: `You already have a pending or approved ${conflict} request on one or more of these dates.`,
        });
        return false;
    }
    await req.assertWfhWriteLock?.();
    return true;
}
