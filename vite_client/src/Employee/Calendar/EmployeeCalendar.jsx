import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { FiCalendar, FiClock, FiAlertCircle, FiRefreshCw, FiChevronLeft, FiChevronRight, FiBell, FiUser } from 'react-icons/fi';
import { toast } from 'react-toastify';
import { useSelector } from 'react-redux';
import axios from '../../utils/axios';
import { isNonWorkingDay } from '../../utils/calendarUtils';
import '../../styles/managerCalendar.css';

const EmployeeCalendar = () => {
  const navigate = useNavigate();
  const [currentYear, setCurrentYear] = useState(new Date().getFullYear());
  const [currentMonth, setCurrentMonth] = useState(new Date().getMonth() + 1);
  const [calendar, setCalendar] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [viewMode, setViewMode] = useState('month');
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [oneOnOneEvents, setOneOnOneEvents] = useState([]);
  const [isSmallScreen, setIsSmallScreen] = useState(
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [showMobileDateDetails, setShowMobileDateDetails] = useState(false);
  const user = useSelector((state) => state.auth.user);
  const employee = useSelector((state) => state.employeeDetails.employee);
  const isManagerView = useSelector((state) =>
    state.auth?.activePortal
      ? state.auth.activePortal === 'line_manager'
      : state.auth?.user?.role === 'manager'
  );

  const canUseAdminCalendarEndpoint = useMemo(() => {
    const role = String(user?.role || employee?.role || '').toLowerCase();
    return ['admin', 'hr', 'executive'].includes(role);
  }, [user, employee]);

  const openMeetingFromCalendar = (event) => {
    if (event?.eventKind !== 'meeting' || !event.meetingId) return;
    const selfId = String(employee?._id || user?._id || '');
    const inviteeId = String(event.inviteeId || '');
    const path =
      selfId && inviteeId && selfId === inviteeId
        ? `/1-on-1?meetingId=${event.meetingId}`
        : `/one-on-one?meetingId=${event.meetingId}`;
    navigate(path);
  };

  useEffect(() => {
    fetchCalendar();
  }, [currentYear, canUseAdminCalendarEndpoint]);

  useEffect(() => {
    const handleResize = () => {
      const small = window.innerWidth < 640;
      setIsSmallScreen(small);
      if (!small) {
        setShowMobileDateDetails(false);
      }
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const fetchCalendar = async () => {
    try {
      setLoading(true);
      setError(null);
      const yearStart = `${currentYear}-01-01`;
      const yearEnd = `${currentYear}-12-31`;
      const endpoint = canUseAdminCalendarEndpoint
        ? `/v1/admin/calendar/${currentYear}`
        : `/v1/employee/calendar/${currentYear}`;
      const [calendarResponse, oneOnOneResponse] = await Promise.all([
        axios.get(endpoint),
        axios.get('/v1/both/one-on-one/one-on-ones', {
          params: { startDate: yearStart, endDate: yearEnd }
        })
      ]);

      const calendarData = calendarResponse?.data?.data || calendarResponse?.data;
      const meetings = oneOnOneResponse?.data?.data || [];
      const mappedMeetings = meetings
        .filter((meeting) => {
          const status = String(meeting?.status || '').toLowerCase();
          // Calendar shows confirmed + pending invitations; hide cancelled/declined
          return !['cancelled', 'declined'].includes(status);
        })
        .map((meeting) => {
          const selfId = String(employee?._id || user?._id || '');
          const managerId = String(meeting?.managerId?._id || meeting?.managerId || '');
          const employeeId = String(meeting?.employeeId?._id || meeting?.employeeId || '');
          const managerName = `${meeting?.managerId?.name || ''} ${meeting?.managerId?.lastName || ''}`.trim();
          const employeeName = `${meeting?.employeeId?.name || ''} ${meeting?.employeeId?.lastName || ''}`.trim();
          const otherName =
            selfId && selfId === managerId
              ? employeeName
              : selfId && selfId === employeeId
                ? managerName
                : managerName || employeeName;
          const title = otherName ? `1:1 with ${otherName}` : '1:1 Meeting';
          return {
            _id: `meeting-${meeting._id}`,
            meetingId: meeting._id,
            organizerId: meeting?.managerId?._id || meeting?.managerId || null,
            inviteeId: meeting?.employeeId?._id || meeting?.employeeId || null,
            name: title,
            date: meeting.scheduledDate,
            type: 'company',
            isActive: true,
            eventKind: 'meeting',
            meetingStatus: meeting.status,
            scheduledTime: meeting.scheduledTime
          };
        });
      setOneOnOneEvents(mappedMeetings);
      if (calendarData) {
        setCalendar(calendarData);
        return;
      }

      setCalendar({
        holidays: [],
        workingDays: {
          monday: true,
          tuesday: true,
          wednesday: true,
          thursday: true,
          friday: true,
          saturday: false,
          sunday: false
        },
        workingHours: {
          startTime: '10:00',
          endTime: '19:00',
          breakDuration: 60
        }
      });
      setOneOnOneEvents([]);
    } catch (error) {
      setError('Failed to fetch calendar data');
      toast.error('Failed to fetch calendar');
      
      setCalendar({
        holidays: [],
        workingDays: {
          monday: true,
          tuesday: true,
          wednesday: true,
          thursday: true,
          friday: true,
          saturday: false,
          sunday: false
        },
        workingHours: {
          startTime: '09:00',
          endTime: '17:00',
          breakDuration: 60
        }
      });
      setOneOnOneEvents([]);
    } finally {
      setLoading(false);
    }
  };

  const getAllEvents = () => {
    const holidayEvents = Array.isArray(calendar?.holidays) ? calendar.holidays : [];
    const meetingEvents = Array.isArray(oneOnOneEvents) ? oneOnOneEvents : [];
    return [...holidayEvents, ...meetingEvents];
  };

  const getHolidaysForMonth = (month) => {
    const events = getAllEvents();
    return events.filter((event) => {
      const holidayDate = new Date(event.date);
      return holidayDate.getMonth() === month - 1 && event.isActive;
    });
  };

  const getMonthName = (month) => {
    const months = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December'
    ];
    return months[month - 1];
  };

  const getWorkingDaysInfo = () => {
    if (!calendar?.workingDays) return null;
    
    const workingDays = Object.entries(calendar.workingDays)
      .filter(([, isWorking]) => isWorking)
      .map(([day]) => day.charAt(0).toUpperCase() + day.slice(1));
    
    return workingDays;
  };

  const getWorkingHoursInfo = () => {
    if (!calendar?.workingHours) return null;
    
    return {
      start: calendar.workingHours.startTime,
      end: calendar.workingHours.endTime,
      break: calendar.workingHours.breakDuration
    };
  };

  const getEventTypeColor = (type) => {
    const key = String(type || '').toLowerCase();
    if (key === 'national') return 'bg-red-500';
    if (key === 'religious') return 'bg-purple-500';
    if (key === 'company') return 'bg-emerald-500';
    if (key === 'regional') return 'bg-yellow-400';
    return 'bg-slate-400';
  };

  const getEventTypeLabel = (type) => {
    const key = String(type || '').toLowerCase();
    if (key === 'national' || key === 'regional') return 'Holiday';
    if (key === 'company') return 'Meeting';
    if (key === 'religious') return 'Deadline';
    return 'Event';
  };

  const getUpcomingEvents = () => {
    const events = getAllEvents();
    if (!events.length) return [];
    const now = new Date();
    now.setHours(0, 0, 0, 0);

    return [...events]
      .filter((event) => event.isActive)
      .map((event) => ({
        ...event,
        dateObj: new Date(event.date)
      }))
      .filter((event) => event.dateObj >= now)
      .sort((a, b) => a.dateObj - b.dateObj)
      .slice(0, 7);
  };

  const getEventsForDateObj = (dateObj) => {
    const events = getAllEvents();
    if (!events.length || !dateObj) return [];
    const yyyy = dateObj.getFullYear();
    const mm = dateObj.getMonth();
    const dd = dateObj.getDate();

    return events.filter((event) => {
      if (!event.isActive) return false;
      const hd = new Date(event.date);
      return hd.getFullYear() === yyyy && hd.getMonth() === mm && hd.getDate() === dd;
    });
  };

  const getWeekDays = (baseDate) => {
    const base = new Date(baseDate);
    const mondayOffset = (base.getDay() + 6) % 7;
    const monday = new Date(base);
    monday.setDate(base.getDate() - mondayOffset);

    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(monday);
      d.setDate(monday.getDate() + i);
      return d;
    });
  };

  const generateCalendarDays = () => {
    const firstDayOfMonth = new Date(currentYear, currentMonth - 1, 1);
    // Convert JS day index (Sun=0) to Monday-first index (Mon=0 ... Sun=6)
    const firstDay = (firstDayOfMonth.getDay() + 6) % 7;
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    
    const days = [];
    for (let i = 0; i < firstDay; i++) {
      days.push(null);
    }
    
    for (let i = 1; i <= daysInMonth; i++) {
      days.push(i);
    }
    
    return days;
  };

  const getHolidaysForDay = (day) => {
    const events = getAllEvents();
    if (!events.length || !day) return [];
    return events.filter((event) => {
      const holidayDate = new Date(event.date);
      return holidayDate.getDate() === day && 
             holidayDate.getMonth() === currentMonth - 1 && 
             holidayDate.getFullYear() === currentYear &&
             event.isActive;
    });
  };

  const getHolidayBgColor = (type) => {
    const colors = {
      national: 'bg-red-50',
      religious: 'bg-purple-50',
      company: 'bg-blue-50',
      regional: 'bg-emerald-50'
    };
    return colors[type] || 'bg-gray-50';
  };

  const isToday = (day) => {
    if (!day) return false;
    const now = new Date();
    return (
      now.getDate() === day &&
      now.getMonth() + 1 === currentMonth &&
      now.getFullYear() === currentYear
    );
  };

  const isSelectedDay = (day) => {
    if (!day) return false;
    return (
      selectedDate.getDate() === day &&
      selectedDate.getMonth() + 1 === currentMonth &&
      selectedDate.getFullYear() === currentYear
    );
  };

  const goToPreviousMonth = () => {
    if (currentMonth === 1) {
      setCurrentYear((prev) => prev - 1);
      setCurrentMonth(12);
      setSelectedDate(new Date(currentYear - 1, 11, 1));
      return;
    }
    setCurrentMonth((prev) => prev - 1);
    setSelectedDate(new Date(currentYear, currentMonth - 2, 1));
  };

  const goToNextMonth = () => {
    if (currentMonth === 12) {
      setCurrentYear((prev) => prev + 1);
      setCurrentMonth(1);
      setSelectedDate(new Date(currentYear + 1, 0, 1));
      return;
    }
    setCurrentMonth((prev) => prev + 1);
    setSelectedDate(new Date(currentYear, currentMonth, 1));
  };

  if (loading) {
    return (
      <div className="page-shell min-h-screen bg-gray-50 transition-all duration-300">
        <div className="page-shell-inner flex items-center justify-center">
          <div className="text-center">
            <div className="mx-auto mb-4 h-12 w-12 animate-spin rounded-full border-b-2 border-theme-secondary"></div>
            <p className="text-gray-600">Loading calendar...</p>
          </div>
        </div>
      </div>
    );
  }

  const holidays = getHolidaysForMonth(currentMonth);
  const workingDays = getWorkingDaysInfo();
  const workingHours = getWorkingHoursInfo();
  const upcomingEvents = getUpcomingEvents();
  const selectedDateEvents = getEventsForDateObj(selectedDate);

  const monthControls = (
            <div className="manager-calendar-controls rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4 md:p-5">
              <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-3">
                <div className="col-span-1 inline-flex min-w-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm sm:gap-2 sm:px-3">
                  <FiCalendar className="hidden h-4 w-4 shrink-0 text-slate-500 sm:block" />
                  <span className="hidden shrink-0 font-medium text-slate-700 sm:inline">Month:</span>
                  <select
                    value={currentMonth}
                    onChange={(e) => setCurrentMonth(parseInt(e.target.value, 10))}
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm"
                    aria-label="Month"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((month) => (
                      <option key={month} value={month}>{getMonthName(month)}</option>
                    ))}
                  </select>
                </div>

                <div className="col-span-1 inline-flex min-w-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm sm:gap-2 sm:px-3">
                  <span className="hidden shrink-0 font-medium text-slate-700 sm:inline">Year:</span>
                  <select
                    value={currentYear}
                    onChange={(e) => setCurrentYear(parseInt(e.target.value, 10))}
                    className="min-w-0 flex-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-sm"
                    aria-label="Year"
                  >
                    {Array.from({ length: 5 }, (_, i) => new Date().getFullYear() + i).map((year) => (
                      <option key={year} value={year}>{year}</option>
                    ))}
                  </select>
                </div>

                <span className="col-span-2 inline-flex w-fit items-center rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-600 sm:col-auto">
                  {holidays.length} holiday{holidays.length === 1 ? '' : 's'}
                </span>
              </div>
            </div>
  );

  const workingSchedule = (workingDays || workingHours) && (
              <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
                <h3 className="mb-3 flex items-center text-sm font-semibold text-slate-900 sm:mb-4 sm:text-base">
                  <FiClock className="mr-2 h-4 w-4 text-[#20C997]" />
                  Working Schedule
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2">
                  {workingDays && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Working Days</h4>
                      <p className="text-sm font-medium leading-relaxed text-slate-700">{workingDays.join(', ')}</p>
                    </div>
                  )}
                  {workingHours && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
                      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">Working Hours</h4>
                      <p className="text-sm font-medium text-slate-700">
                        {workingHours.start} - {workingHours.end}
                        {workingHours.break > 0 && (
                          <span className="mt-1 block text-xs text-slate-500">Break: {workingHours.break} minutes</span>
                        )}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            );

  return (
    <div className={`page-shell min-h-screen bg-[#F4F6FB] transition-all duration-300${isManagerView ? ' manager-calendar' : ''}`}>
      <div className="page-shell-inner hrms-stack">
        <div className="manager-calendar-header rounded-2xl border border-slate-100 bg-white p-4 shadow-sm sm:p-5 md:p-6">
          <div className="flex flex-col gap-3 sm:gap-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl lg:text-3xl">
                Employee Calendar
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Manage your schedule and milestones.
              </p>
            </div>
            <div className="flex w-full items-center gap-2 sm:w-auto sm:flex-wrap sm:gap-3">
              <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-50 p-1 text-sm sm:w-auto">
                <button
                  type="button"
                  onClick={() => setViewMode('month')}
                  className={`flex-1 rounded-lg px-3 py-2 font-semibold sm:flex-none sm:px-4 sm:py-1.5 ${viewMode === 'month' ? 'bg-[#20C997] text-white' : 'text-slate-600'}`}
                >
                  Month
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('week')}
                  className={`flex-1 rounded-lg px-3 py-2 font-medium sm:flex-none sm:px-4 sm:py-1.5 ${viewMode === 'week' ? 'bg-[#20C997] text-white' : 'text-slate-600'}`}
                >
                  Week
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('day')}
                  className={`flex-1 rounded-lg px-3 py-2 font-medium sm:flex-none sm:px-4 sm:py-1.5 ${viewMode === 'day' ? 'bg-[#20C997] text-white' : 'text-slate-600'}`}
                >
                  Day
                </button>
              </div>
              <button
                type="button"
                className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full border border-slate-200 text-slate-600 sm:flex"
                aria-label="Notifications"
              >
                <FiBell className="h-4 w-4" />
              </button>
              <div className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 sm:flex">
                <FiUser className="h-4 w-4" />
              </div>
            </div>
          </div>
        </div>

        {/* Error Display */}
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-3 shadow-sm sm:p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-2">
                <FiAlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-500" />
                <div className="min-w-0">
                  <p className="font-medium text-red-800">Error Loading Calendar</p>
                  <p className="text-sm text-red-600">{error}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={fetchCalendar}
                className="inline-flex w-full items-center justify-center rounded-md bg-red-100 px-3 py-2 text-red-700 transition-colors hover:bg-red-200 sm:ml-4 sm:w-auto sm:py-1"
              >
                <FiRefreshCw className="mr-1 h-4 w-4" />
                Retry
              </button>
            </div>
          </div>
        )}

        <div className="hrms-main-rail">
          <div className="min-w-0 space-y-4 sm:space-y-5">
            {!isManagerView && monthControls}

            {/* Calendar Grid */}
            <div className="manager-calendar-panel overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:rounded-3xl sm:p-5 md:p-6">
              {isManagerView && monthControls}
              <div className="mb-3 flex flex-col gap-3 sm:mb-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-start">
                  <h3 className="min-w-0 truncate text-xl font-bold tracking-tight text-slate-900 sm:text-2xl lg:text-3xl">
                    {getMonthName(currentMonth)} {currentYear}
                  </h3>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={goToPreviousMonth}
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 sm:p-1.5"
                      aria-label="Previous month"
                    >
                      <FiChevronLeft className="h-5 w-5 sm:h-4 sm:w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={goToNextMonth}
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 sm:p-1.5"
                      aria-label="Next month"
                    >
                      <FiChevronRight className="h-5 w-5 sm:h-4 sm:w-4" />
                    </button>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const now = new Date();
                    setCurrentYear(now.getFullYear());
                    setCurrentMonth(now.getMonth() + 1);
                    setSelectedDate(now);
                  }}
                  className="w-full rounded-lg border border-[#20C997]/25 bg-[#20C997]/10 px-3 py-2 text-sm font-semibold text-[#0a8f6c] hover:bg-[#20C997]/15 sm:w-auto sm:border-0 sm:bg-transparent sm:py-1.5 sm:hover:bg-[#20C997]/10"
                >
                  Go to today
                </button>
              </div>

              {viewMode === 'month' && (
                <>
                  {/* Weekdays Header */}
                  <div className="mb-1 grid grid-cols-7 gap-0.5 text-center text-[10px] font-semibold uppercase tracking-wide text-slate-400 sm:mb-2 sm:gap-2 sm:text-[11px]">
                    {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
                      <div key={d} className="py-1.5 sm:py-2">
                        <span className="sm:hidden">{d.charAt(0)}</span>
                        <span className="hidden sm:inline">{d}</span>
                      </div>
                    ))}
                  </div>

                  {/* Days */}
                  <div className="manager-calendar-days grid grid-cols-7 gap-0.5 sm:gap-2">
                    {generateCalendarDays().map((day, idx) => {
                      const holidaysOnDay = day ? getHolidaysForDay(day) : [];
                      const hasHoliday = holidaysOnDay.length > 0;
                      const firstHoliday = hasHoliday ? holidaysOnDay[0] : null;
                      const today = isToday(day);
                      const selected = isSelectedDay(day);

                      let bgClass = 'bg-white';
                      if (today) {
                        bgClass = 'bg-[#20C997] text-white';
                      } else if (hasHoliday) {
                        bgClass = getHolidayBgColor(firstHoliday.type);
                      } else if (
                        day &&
                        isNonWorkingDay(calendar?.workingDays, currentYear, currentMonth, day)
                      ) {
                        bgClass = 'bg-gray-100';
                      }

                      return (
                        <button
                          type="button"
                          key={idx}
                          onClick={() => {
                            if (!day) return;
                            setSelectedDate(new Date(currentYear, currentMonth - 1, day));
                            if (isSmallScreen) {
                              setShowMobileDateDetails(true);
                            }
                          }}
                          className={`min-h-[44px] rounded-lg border border-slate-100 p-1 text-left transition sm:min-h-[100px] sm:rounded-xl sm:p-2 ${day ? bgClass : 'bg-slate-50'} ${selected ? 'ring-2 ring-[#20C997]/50' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-0.5">
                            <span className={`text-xs font-semibold sm:text-sm ${today ? 'text-white' : 'text-slate-700'}`}>
                              {day || ''}
                            </span>
                            {today && (
                              <span className="hidden rounded-full bg-white/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide sm:inline">
                                Today
                              </span>
                            )}
                          </div>
                          {day && holidaysOnDay.length > 0 && (
                            <>
                              <div className="mt-1 flex flex-wrap justify-center gap-0.5 sm:hidden">
                                {holidaysOnDay.slice(0, 3).map((holiday) => (
                                  <span
                                    key={holiday._id || holiday.name}
                                    className={`h-1.5 w-1.5 rounded-full ${today ? 'bg-white' : getEventTypeColor(holiday.type)}`}
                                  />
                                ))}
                              </div>
                              <div className="mt-2 hidden space-y-1 sm:block">
                                {holidaysOnDay.slice(0, 2).map((holiday) => (
                                  <div key={holiday._id || holiday.name} className="flex items-center gap-1">
                                    <span className={`h-2 w-2 shrink-0 rounded-full ${getEventTypeColor(holiday.type)}`} />
                                    <span className={`truncate text-[10px] font-medium ${today ? 'text-white' : 'text-slate-700'}`}>
                                      {holiday.name}
                                    </span>
                                  </div>
                                ))}
                                {holidaysOnDay.length > 2 && (
                                  <p className={`text-[10px] font-semibold ${today ? 'text-white/90' : 'text-slate-500'}`}>
                                    +{holidaysOnDay.length - 2} more
                                  </p>
                                )}
                              </div>
                            </>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {viewMode === 'week' && (
                <div className="space-y-3">
                  <div className="grid grid-cols-7 gap-1 sm:gap-2">
                    {getWeekDays(selectedDate).map((dateObj) => {
                      const day = dateObj.getDate();
                      const month = dateObj.getMonth() + 1;
                      const year = dateObj.getFullYear();
                      const inCurrentMonth = month === currentMonth && year === currentYear;
                      const today = new Date().toDateString() === dateObj.toDateString();
                      const events = getEventsForDateObj(dateObj);
                      const selected = dateObj.toDateString() === selectedDate.toDateString();

                      return (
                        <button
                          type="button"
                          key={dateObj.toISOString()}
                          onClick={() => setSelectedDate(dateObj)}
                          aria-label={dateObj.toLocaleDateString(undefined, { dateStyle: 'full' })}
                          aria-pressed={selected}
                          className={`min-h-14 min-w-0 rounded-lg border px-0.5 py-1.5 text-center sm:rounded-xl sm:p-3 sm:text-left ${
                            inCurrentMonth ? 'border-slate-200 bg-white' : 'border-slate-100 bg-slate-50'
                          } ${today ? 'ring-2 ring-[#20C997]/40' : ''} ${selected ? 'border-[#20C997]' : ''}`}
                        >
                          <p aria-hidden="true" className="text-[10px] font-semibold uppercase text-slate-500 sm:text-xs">
                            <span className="sm:hidden">{dateObj.toLocaleDateString(undefined, { weekday: 'narrow' })}</span>
                            <span className="hidden sm:inline">{dateObj.toLocaleDateString(undefined, { weekday: 'short' })}</span>
                          </p>
                          <p className="text-sm font-bold text-slate-800 sm:mt-1 sm:text-lg">{day}</p>
                          <div aria-hidden="true" className="mt-1 flex flex-wrap justify-center gap-0.5 sm:mt-2 sm:justify-start sm:gap-1">
                            {events.slice(0, 3).map((event) => (
                              <span
                                key={event._id || event.name}
                                className={`h-1 w-1 rounded-full sm:h-2 sm:w-2 ${getEventTypeColor(event.type)}`}
                              />
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-4">
                    <p className="text-sm font-semibold text-slate-800">Events this week</p>
                    <ul className="mt-2 space-y-2 text-sm text-slate-600">
                      {getWeekDays(selectedDate)
                        .flatMap((d) => getEventsForDateObj(d).map((evt) => ({ evt, d })))
                        .slice(0, 8)
                        .map(({ evt, d }, idx) => (
                          <li key={`${evt._id || evt.name}-${idx}`} className="flex min-w-0 items-start gap-2">
                            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${getEventTypeColor(evt.type)}`} />
                            <span className="min-w-0 break-words">
                              {d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} - {evt.name}
                            </span>
                          </li>
                        ))}
                      {getWeekDays(selectedDate).every((d) => getEventsForDateObj(d).length === 0) && (
                        <li className="text-slate-500">No events this week.</li>
                      )}
                    </ul>
                  </div>
                </div>
              )}

              {viewMode === 'day' && (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 sm:p-5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    {selectedDate.toLocaleDateString(undefined, {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                      year: 'numeric'
                    })}
                  </p>
                  <div className="mt-3 space-y-3 sm:mt-4">
                    {getEventsForDateObj(selectedDate).length === 0 ? (
                      <p className="text-sm text-slate-600">No events for this day.</p>
                    ) : (
                      getEventsForDateObj(selectedDate).map((event) => (
                        <button
                          type="button"
                          key={event._id || event.name}
                          onClick={() => openMeetingFromCalendar(event)}
                          className={`w-full rounded-lg border border-slate-200 bg-white p-3 text-left ${
                            event.eventKind === 'meeting' ? 'hover:border-[#20C997]/40' : ''
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${getEventTypeColor(event.type)}`} />
                            <p className="truncate font-semibold text-slate-900">{event.name}</p>
                          </div>
                          <p className="mt-1 text-xs font-semibold uppercase text-slate-500">
                            {event.eventKind === 'meeting'
                              ? `1:1 · ${event.meetingStatus || 'Meeting'}${event.scheduledTime ? ` · ${event.scheduledTime}` : ''}`
                              : getEventTypeLabel(event.type)}
                          </p>
                        </button>
                      ))
                    )}

                    <div className="rounded-lg border border-slate-200 bg-white p-3">
                      <p className="text-sm font-semibold text-slate-800">Day status</p>
                      {isNonWorkingDay(
                        calendar?.workingDays,
                        selectedDate.getFullYear(),
                        selectedDate.getMonth() + 1,
                        selectedDate.getDate()
                      ) ? (
                        <p className="mt-1 text-sm text-slate-600">Non-working day</p>
                      ) : (
                        <p className="mt-1 text-sm text-slate-600">
                          Working day{workingHours ? ` • ${workingHours.start} - ${workingHours.end}` : ''}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* Legend */}
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 sm:mt-6 sm:gap-5 sm:text-xs">
                <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-yellow-400" /> Leave</span>
                <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-red-500" /> Holiday</span>
                <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> Meeting</span>
                <span className="inline-flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full bg-purple-500" /> Deadline</span>
              </div>
            </div>

            {!isManagerView && workingSchedule}
          </div>

          {/* Upcoming Events */}
          <div className={isManagerView ? "manager-calendar-sidebar" : "contents"}>
          <aside className="manager-calendar-upcoming rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:rounded-3xl sm:p-5">
            <div className="mb-3 flex items-start justify-between gap-2 sm:mb-4">
              <h3 className="text-lg font-bold tracking-tight text-slate-900 sm:text-2xl lg:text-3xl">
                Upcoming Events
              </h3>
              <span className="shrink-0 rounded-lg bg-[#ECFDF5] px-2 py-1 text-xs font-semibold text-[#0a8f6c]">
                {upcomingEvents.length} Upcoming
              </span>
            </div>

            {upcomingEvents.length === 0 ? (
              <p className="text-sm text-slate-500">No upcoming events.</p>
            ) : (
              <div className="space-y-3">
                {upcomingEvents.map((event) => (
                  <button
                    type="button"
                    key={event._id || `${event.name}-${event.date}`}
                    onClick={() => openMeetingFromCalendar(event)}
                    className={`w-full rounded-2xl border border-slate-100 bg-slate-50 p-3.5 text-left sm:p-4 ${
                      event.eventKind === 'meeting' ? 'transition hover:border-[#20C997]/40' : ''
                    }`}
                  >
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      {event.dateObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}
                      {event.scheduledTime ? ` · ${event.scheduledTime}` : ''}
                    </p>
                    <p className="mt-2 text-sm font-semibold text-slate-900 sm:text-base">{event.name}</p>
                    <div className="mt-2 flex items-center gap-2">
                      <span className={`h-2 w-2 rounded-full ${getEventTypeColor(event.type)}`} />
                      <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                        {event.eventKind === 'meeting'
                          ? `1:1 · ${event.meetingStatus || 'Meeting'}`
                          : getEventTypeLabel(event.type)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 rounded-2xl bg-[#F0FDF9] p-3 text-sm text-[#0a8f6c] sm:mt-5 sm:p-4">
              Keep an eye on upcoming events and holidays to plan your work week better.
            </div>
          </aside>
          {isManagerView && workingSchedule}
          </div>
        </div>
      </div>

      {/* Mobile day details bottom sheet */}
      {showMobileDateDetails && isSmallScreen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:hidden"
          onClick={() => setShowMobileDateDetails(false)}
          role="presentation"
        >
          <div
            className="max-h-[85vh] w-full overflow-y-auto rounded-t-2xl bg-white p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Day details"
          >
            <div className="mb-3 flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Selected day</p>
                <p className="mt-0.5 text-base font-bold text-slate-900">
                  {selectedDate.toLocaleDateString(undefined, {
                    weekday: 'long',
                    month: 'long',
                    day: 'numeric',
                    year: 'numeric'
                  })}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileDateDetails(false)}
                className="shrink-0 rounded-lg px-2 py-1 text-sm font-medium text-slate-500 hover:bg-slate-100"
              >
                Close
              </button>
            </div>

            <div className="space-y-2">
              {selectedDateEvents.length === 0 ? (
                <p className="rounded-lg border border-slate-100 bg-slate-50 p-3 text-sm text-slate-600">
                  No events for this day.
                </p>
              ) : (
                selectedDateEvents.map((event) => (
                  <button
                    type="button"
                    key={event._id || event.name}
                    onClick={() => {
                      setShowMobileDateDetails(false);
                      openMeetingFromCalendar(event);
                    }}
                    className={`w-full rounded-lg border border-slate-200 bg-white p-3 text-left ${
                      event.eventKind === 'meeting' ? 'cursor-pointer transition active:bg-slate-50' : ''
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${getEventTypeColor(event.type)}`} />
                      <p className="truncate text-sm font-semibold text-slate-900">{event.name}</p>
                    </div>
                    <p className="mt-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      {event.eventKind === 'meeting'
                        ? `1:1 · ${event.meetingStatus || 'Meeting'}${event.scheduledTime ? ` · ${event.scheduledTime}` : ''}`
                        : getEventTypeLabel(event.type)}
                    </p>
                  </button>
                ))
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <p className="text-sm font-semibold text-slate-800">Day status</p>
                {isNonWorkingDay(
                  calendar?.workingDays,
                  selectedDate.getFullYear(),
                  selectedDate.getMonth() + 1,
                  selectedDate.getDate()
                ) ? (
                  <p className="mt-1 text-sm text-slate-600">Non-working day</p>
                ) : (
                  <p className="mt-1 text-sm text-slate-600">
                    Working day{workingHours ? ` • ${workingHours.start} - ${workingHours.end}` : ''}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default EmployeeCalendar;
