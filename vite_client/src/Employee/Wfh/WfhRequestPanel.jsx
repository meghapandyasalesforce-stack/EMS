import { formatRequestApprovalStatus } from '../../utils/approvalStatusDisplay';
import React, { useEffect, useMemo, useState } from 'react';
import axios from '../../utils/axios';
import { toast } from 'react-toastify';
import { FiSend, FiLoader, FiClock } from 'react-icons/fi';
import '../../styles/wfhRequestUI.css';

const toDateInput = (d) => {
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const toLocalDateKey = (value) => {
  if (!value) return '';
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.trim())) {
    return value.trim().slice(0, 10);
  }
  return toDateInput(value);
};

const expandLocalDateKeys = (from, to) => {
  if (!from || !to || to < from) return [];
  const keys = [];
  const cursor = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  while (cursor <= end) {
    keys.push(toDateInput(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
};

const formatDate = (value) => {
  if (!value) return '--';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '--';
  return dt.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};

const formatWfhDateRange = (from, to) => {
  if (!from) return '--';
  const fromStr = formatDate(from);
  if (!to || new Date(to).toDateString() === new Date(from).toDateString()) {
    return fromStr;
  }
  return `${fromStr} – ${formatDate(to)}`;
};

const formatWfhType = (wfhType, halfDayType) => {
  const type = wfhType || 'full_day';
  if (type === 'half_day') {
    return halfDayType === 'first_half' ? 'Half Day · Morning' : 'Half Day · Afternoon';
  }
  return 'Full Day';
};

const statusClass = (status) => {
  if (status === 'approved') return 'wfh-ui__pill wfh-ui__pill--approved';
  if (status === 'cancelled') return 'wfh-ui__pill wfh-ui__pill--rejected';
  if (status === 'rejected') return 'wfh-ui__pill wfh-ui__pill--rejected';
  return 'wfh-ui__pill wfh-ui__pill--pending';
};

const emptyToday = () => toDateInput(new Date());

/**
 * Independent WFH applications using the existing approval workflow.
 */
const WfhRequestPanel = () => {
  const [wfhDateFrom, setWfhDateFrom] = useState(emptyToday);
  const [wfhDateTo, setWfhDateTo] = useState(emptyToday);
  const [isHalfDay, setIsHalfDay] = useState(false);
  const [halfDayType, setHalfDayType] = useState('');
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [cancellingId, setCancellingId] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [dateWarning, setDateWarning] = useState('');
  const [requests, setRequests] = useState([]);
  const [loadingRequests, setLoadingRequests] = useState(true);
  const [wfhAvailability, setWfhAvailability] = useState([]); // [{ date, excluded }]

  const isSameDay = Boolean(wfhDateFrom && wfhDateTo && wfhDateFrom === wfhDateTo);

  const availabilityByDate = useMemo(() => {
    const map = new Map();
    (wfhAvailability || []).forEach((entry) => {
      const key = toLocalDateKey(entry.date);
      if (key) map.set(key, entry);
    });
    return map;
  }, [wfhAvailability]);

  const resetForm = () => {
    setDateWarning('');
    setWfhDateFrom(emptyToday());
    setWfhDateTo(emptyToday());
    setIsHalfDay(false);
    setHalfDayType('');
    setReason('');
    setRemarks('');
  };

  const fetchMyRequests = async () => {
    try {
      setLoadingRequests(true);
      const res = await axios.get('/v1/both/wfh-requests/my', { withCredentials: true });
      setRequests(res.data?.requests || []);
    } catch {
      setRequests([]);
    } finally {
      setLoadingRequests(false);
    }
  };

  useEffect(() => {
    fetchMyRequests();
  }, []);

  useEffect(() => {
    const years = new Set();
    const firstYear = Number(wfhDateFrom.slice(0, 4));
    const lastYear = Number(wfhDateTo.slice(0, 4));
    for (let year = Math.max(2020, firstYear); year <= Math.min(2050, lastYear); year += 1) years.add(year);
    if (!years.size) years.add(new Date().getFullYear());

    let cancelled = false;
    (async () => {
      try {
        const results = await Promise.all(
          [...years].map((year) =>
            axios.get(`/v1/employee/calendar/${year}`, { withCredentials: true })
          )
        );
        if (cancelled) return;
        const merged = results.flatMap((res) => res.data?.wfhDates || []);
        setWfhAvailability(merged);
      } catch {
        if (!cancelled) setWfhAvailability([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [wfhDateFrom, wfhDateTo]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setDateWarning('');
    if (!wfhDateFrom) {
      toast.error('Please select the WFH start date');
      return;
    }
    if (!wfhDateTo) {
      toast.error('Please select the WFH end date');
      return;
    }
    if (new Date(wfhDateTo) < new Date(wfhDateFrom)) {
      toast.error('End date cannot be before start date');
      return;
    }
    if (isHalfDay && !halfDayType) {
      toast.error('Please select First Half or Second Half');
      return;
    }
    if (!reason.trim()) {
      toast.error('Please enter a reason');
      return;
    }

    const rangeKeys = expandLocalDateKeys(wfhDateFrom, wfhDateTo);
    const scheduled = rangeKeys.filter((key) => availabilityByDate.get(key)?.scheduled);
    if (scheduled.length) {
      setDateWarning(`HR has already scheduled WFH for you on: ${scheduled.join(', ')}. Please choose a non-overlapping date range.`);
      return;
    }
    const duplicates = rangeKeys.filter((key) => requests.some((request) =>
      ['pending', 'submitted', 'approved'].includes(request.status) &&
      key >= toLocalDateKey(request.wfhDate) && key <= toLocalDateKey(request.wfhDateTo || request.wfhDate)));
    if (duplicates.length) {
      setDateWarning(`You already have a pending or approved WFH request on: ${duplicates.join(', ')}`);
      return;
    }

    try {
      setSubmitting(true);
      const wfhType = isHalfDay ? 'half_day' : 'full_day';
      const res = await axios.post(
        '/v1/both/wfh-requests',
        { wfhDateFrom, wfhDateTo, wfhType, halfDayType, reason: reason.trim(), remarks: remarks.trim() },
        { withCredentials: true }
      );
      toast.success(res.data?.message || 'Work From Home request submitted');
      resetForm();
      fetchMyRequests();
    } catch (error) {
      const response = error?.response?.data;
      if (['WFH_HR_SCHEDULE_CONFLICT', 'WFH_REQUEST_CONFLICT', 'EMPLOYEE_DAY_REQUEST_CONFLICT'].includes(response?.code)) {
        setDateWarning(response.message);
      } else {
        toast.error(response?.message || 'Failed to submit Work From Home request');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const cancelRequest = async (request) => {
    if (!window.confirm('Cancel this WFH request? It will no longer authorize WFH punch-in.')) return;
    try {
      setCancellingId(request._id);
      const res = await axios.put(`/v1/both/wfh-requests/${request._id}/cancel`, {}, { withCredentials: true });
      toast.success(res.data?.message || 'WFH request cancelled');
      await fetchMyRequests();
    } catch (error) {
      toast.error(error?.response?.data?.message || 'Failed to cancel WFH request');
    } finally {
      setCancellingId(null);
    }
  };

  const renderCancel = (request) => ['pending', 'submitted', 'approved'].includes(request.status) ? (
    <button type="button" className="wfh-ui__cancel" disabled={cancellingId === request._id} onClick={() => cancelRequest(request)}>
      {cancellingId === request._id ? 'Cancelling…' : 'Cancel request'}
    </button>
  ) : null;

  const renderStatus = (r) => {
    const status = r.status === 'submitted' ? 'pending' : r.status || 'pending';
    return (
      <span
        className={statusClass(status)}
        title={status === 'rejected' && r.reviewNote ? r.reviewNote : undefined}
      >
        {status === 'cancelled' ? 'Cancelled by you' : formatRequestApprovalStatus(r)}
      </span>
    );
  };

  return (
    <div className="wfh-ui space-y-4">
      <form onSubmit={handleSubmit} className="wfh-ui__form">
        <h2 className="wfh-ui__title">New Work From Home Request</h2>
        <p className="text-sm text-slate-500 -mt-2 mb-1">
          Apply independently for any date range. Dates already assigned to you by HR cannot overlap your request. Approval is required before WFH punch-in.
        </p>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="wfh-ui__label" htmlFor="wfh-date-from">
              From date <span className="text-red-500">*</span>
            </label>
            <input
              id="wfh-date-from"
              type="date"
              value={wfhDateFrom}
              onChange={(e) => {
                setDateWarning('');
                const next = e.target.value;
                setWfhDateFrom(next);
                if (wfhDateTo && next > wfhDateTo) {
                  setWfhDateTo(next);
                }
                if (isHalfDay && next !== wfhDateTo) {
                  setIsHalfDay(false);
                  setHalfDayType('');
                }
              }}
              className="wfh-ui__field"
              required
            />
          </div>
          <div>
            <label className="wfh-ui__label" htmlFor="wfh-date-to">
              To date <span className="text-red-500">*</span>
            </label>
            <input
              id="wfh-date-to"
              type="date"
              value={wfhDateTo}
              min={wfhDateFrom}
              onChange={(e) => {
                setDateWarning('');
                const next = e.target.value;
                setWfhDateTo(next);
                if (isHalfDay && next !== wfhDateFrom) {
                  setIsHalfDay(false);
                  setHalfDayType('');
                }
              }}
              disabled={isHalfDay}
              className="wfh-ui__field"
              required
            />
          </div>
        </div>

        <div className="wfh-ui__half">
          <label
            className={`wfh-ui__half-check ${!isSameDay ? 'wfh-ui__half-check--disabled' : ''}`}
            htmlFor="half-day-wfh"
            title={!isSameDay ? 'Half day is only available when From and To are the same day' : undefined}
          >
            <input
              type="checkbox"
              id="half-day-wfh"
              checked={isHalfDay}
              disabled={!isSameDay}
              onChange={(e) => {
                setIsHalfDay(e.target.checked);
                if (e.target.checked) {
                  setWfhDateTo(wfhDateFrom);
                }
                setHalfDayType('');
              }}
            />
            Half day WFH
          </label>
          {isHalfDay && (
            <select
              id="half-day-type"
              value={halfDayType}
              onChange={(e) => setHalfDayType(e.target.value)}
              className="wfh-ui__field max-w-[240px] py-1.5"
              required
              aria-label="Half day type"
            >
              <option value="">Select half</option>
              <option value="first_half">First half (morning)</option>
              <option value="second_half">Second half (afternoon)</option>
            </select>
          )}
        </div>

        <div className="mt-4 space-y-4">
          <div>
            <label className="wfh-ui__label" htmlFor="wfh-reason">
              Reason <span className="text-red-500">*</span>
            </label>
            <div className="wfh-ui__textarea-wrap">
              <textarea
                id="wfh-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Why do you plan to work from home during this period?"
                className="wfh-ui__field"
                required
              />
              <span className="wfh-ui__count">{reason.length}/500</span>
            </div>
          </div>
          <div>
            <label className="wfh-ui__label" htmlFor="wfh-remarks">
              Remarks <span className="font-normal text-slate-400">(optional)</span>
            </label>
            <div className="wfh-ui__textarea-wrap">
              <textarea
                id="wfh-remarks"
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Any additional information"
                className="wfh-ui__field"
              />
              <span className="wfh-ui__count">{remarks.length}/500</span>
            </div>
          </div>
        </div>

        <div className="wfh-ui__actions">
          <button type="submit" disabled={submitting} className="wfh-ui__submit">
            {submitting ? <FiLoader className="h-4 w-4 animate-spin" /> : <FiSend className="h-4 w-4" />}
            {submitting ? 'Submitting…' : 'Submit WFH request'}
          </button>
          <button type="button" className="wfh-ui__cancel" onClick={resetForm} disabled={submitting}>
            Cancel
          </button>
        </div>
        {dateWarning && (
          <p role="alert" className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {dateWarning}
          </p>
        )}
      </form>

      <section className="wfh-ui__list">
        <div className="wfh-ui__list-head">
          <h3>My WFH requests</h3>
          <p>
            {loadingRequests
              ? 'Loading…'
              : `${requests.length} request${requests.length === 1 ? '' : 's'}`}
          </p>
        </div>

        {loadingRequests ? (
          <div className="flex items-center gap-2 py-6 text-sm text-[#64748b]">
            <FiLoader className="h-4 w-4 animate-spin text-[var(--wfh-primary)]" />
            Loading requests…
          </div>
        ) : requests.length === 0 ? (
          <div className="wfh-ui__empty">No Work From Home requests yet.</div>
        ) : (
          <>
            <div className="wfh-ui__desktop wfh-ui__table-wrap">
              <table className="wfh-ui__table">
                <thead>
                  <tr>
                    <th>WFH date(s)</th>
                    <th>Type</th>
                    <th>Reason</th>
                    <th>Remarks</th>
                    <th>Submitted on</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {requests.map((r) => (
                    <tr key={r._id}>
                      <td className="whitespace-nowrap font-semibold text-[var(--wfh-navy)]">
                        {formatWfhDateRange(r.wfhDate, r.wfhDateTo)}
                      </td>
                      <td className="whitespace-nowrap">
                        <span className="wfh-ui__type">
                          {formatWfhType(r.wfhType, r.halfDayType)}
                        </span>
                      </td>
                      <td className="max-w-[220px] truncate" title={r.reason}>
                        {r.reason}
                      </td>
                      <td className="max-w-[160px] truncate text-slate-500" title={r.remarks || ''}>
                        {r.remarks || '—'}
                      </td>
                      <td className="whitespace-nowrap text-slate-500">
                        <span className="inline-flex items-center gap-1 text-xs">
                          <FiClock className="h-3 w-3" />
                          {formatDate(r.createdAt)}
                        </span>
                      </td>
                      <td className="whitespace-nowrap">{renderStatus(r)}</td>
                      <td>{renderCancel(r)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="wfh-ui__cards">
              {requests.map((r) => (
                <article key={r._id} className="wfh-ui__card">
                  <div className="wfh-ui__card-row">
                    <div>
                      <p className="text-xs text-slate-500 mb-1">WFH date(s)</p>
                      <p className="text-sm font-semibold text-[var(--wfh-navy)]">
                        {formatWfhDateRange(r.wfhDate, r.wfhDateTo)}
                      </p>
                      <p className="mt-1">
                        <span className="wfh-ui__type">
                          {formatWfhType(r.wfhType, r.halfDayType)}
                        </span>
                      </p>
                    </div>
                    {renderStatus(r)}
                  </div>
                  <dl className="wfh-ui__meta">
                    <div>
                      <dt>Reason</dt>
                      <dd>{r.reason || '—'}</dd>
                    </div>
                    <div>
                      <dt>Remarks</dt>
                      <dd>{r.remarks || '—'}</dd>
                    </div>
                    <div className="col-span-2">
                      <dt>Submitted on</dt>
                      <dd className="inline-flex items-center gap-1">
                        <FiClock className="h-3 w-3 text-slate-400" />
                        {formatDate(r.createdAt)}
                      </dd>
                    </div>
                  </dl>
                  {renderCancel(r)}
                </article>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
};

export default WfhRequestPanel;
