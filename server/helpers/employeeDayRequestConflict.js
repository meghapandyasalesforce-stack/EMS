import CompOff from '../models/compOff.model.js';
import Leave from '../models/leave.model.js';
import WfhRequest from '../models/wfhRequest.model.js';
import { getEffectiveTimezone } from './organizationTimezoneService.js';
import { getDateKeyInTimezone, getStartOfDayInTimezone } from './timezoneHelper.js';
import { parseLocalDate, toDateKey } from './wfhCalendarHelper.js';

const DAY_MS = 86_400_000;

function leaveDateKey(date, timezone) {
    const iso = date.toISOString();
    // Date-only leave is stored at UTC midnight. Older submissions may store local midnight.
    if (!iso.endsWith('T00:00:00.000Z') &&
        getStartOfDayInTimezone(date, timezone).getTime() === date.getTime()) {
        return getDateKeyInTimezone(date, timezone);
    }
    return iso.slice(0, 10);
}

export async function findEmployeeDayRequestConflict({ organizationId, employeeId, startDate, endDate = startDate, leaveDates = false }) {
    const timezone = await getEffectiveTimezone(organizationId);
    const from = leaveDates ? leaveDateKey(startDate, timezone) : toDateKey(startDate);
    const to = leaveDates ? leaveDateKey(endDate, timezone) : toDateKey(endDate);
    if (!from || !to || from > to) return null;

    const utcStart = new Date(`${from}T00:00:00.000Z`);
    const utcEnd = new Date(`${to}T23:59:59.999Z`);
    const localStart = parseLocalDate(from);
    const localEnd = parseLocalDate(to);
    localEnd.setHours(23, 59, 59, 999);
    const active = { $in: ['pending', 'approved'] };

    const [leaves, wfh, compOff] = await Promise.all([
        Leave.find({
            organizationId, employee: employeeId, status: active,
            startDate: { $lte: new Date(utcEnd.getTime() + DAY_MS) },
            endDate: { $gte: new Date(utcStart.getTime() - DAY_MS) },
        }).select('leaveType startDate endDate').lean(),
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

    const leave = leaves.find((row) =>
        leaveDateKey(row.startDate, timezone) <= to && leaveDateKey(row.endDate, timezone) >= from
    );
    if (leave) return leave.leaveType === 'compensatory' ? 'Comp-Off leave' : 'Leave';
    if (wfh) return 'WFH';
    if (compOff) return 'Comp-Off';
    return null;
}

export async function checkEmployeeDayRequest(req, res, dates) {
    const conflict = await findEmployeeDayRequestConflict(dates);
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
