import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import {
  FiActivity,
  FiAlertTriangle,
  FiArrowRight,
  FiArrowUpRight,
  FiBarChart2,
  FiBriefcase,
  FiCalendar,
  FiClipboard,
  FiChevronRight,
  FiDollarSign,
  FiDownload,
  FiLayers,
  FiTarget,
  FiUsers,
  FiHeadphones,
  FiSearch,
  FiTrendingUp,
  FiZap
} from "react-icons/fi";
import { format } from "date-fns";
import { toast } from "react-toastify";
import {
  useAttendanceSummary,
  useCriticalAlerts,
  useDepartmentPerformance,
  useEmployeeTrends,
  useEmployees,
  useExecutiveKPIs,
  useExpenses,
  useLeaves,
  usePredictiveAnalytics,
  useProjectPortfolio,
  useProjects,
  useStrategicInsights
} from "../../Hooks/useDashboardData";
import LoadingSpinner from "../../components/LoadingSpinner";
import AttendanceBox from "../../Employee/Attendance/AttendanceBox";
import { handleApiError } from "../../utils/errorHandler";
import AnnouncementBanner from '../../components/AnnouncementBanner';
import { mergeSessionProfile } from "../../utils/profileUtils";
import { formatStatusLabel, formatUiLabel, UI_FORM_LABEL_CLASS } from "../../utils/textFormat.js";
import { getTimeGreeting } from "../../utils/timeGreeting";
import "./DashboardAdministration.css";

const EMPTY_EMPLOYEES = [];
const METRIC_ICONS = {
  completion: FiTarget,
  headcount: FiUsers,
  utilization: FiActivity,
  attendance: FiCalendar
};

const LEADERSHIP_VIEWS = {
  ceo: { title: "Organization overview", metric: "headcount", panels: ["trend", "approvals", "departments", "projects", "forecast", "roster", "portfolio"] },
  cto: { title: "Technology overview", metric: "completion", panels: ["projects", "portfolio", "departments", "trend", "roster", "forecast", "approvals"] },
  cfo: { title: "Finance overview", metric: "headcount", panels: ["forecast", "approvals", "trend", "departments", "roster", "projects", "portfolio"] },
  vp: { title: "Performance overview", metric: "utilization", panels: ["departments", "projects", "trend", "roster", "portfolio", "forecast", "approvals"] },
  executive: { title: "Leadership overview", metric: "headcount", panels: ["trend", "departments", "projects", "approvals", "roster", "portfolio", "forecast"] }
};

const TECHNOLOGY_SECTIONS = [
  { id: "overview", label: "Overview", icon: FiActivity, search: "Search projects" },
  { id: "analytics", label: "Analytics", icon: FiBarChart2, search: "Search insights" },
  { id: "operations", label: "Operations", icon: FiLayers, search: "Search departments" }
];

const LEADERSHIP_POSITIONS = {
  "chief executive officer": "ceo",
  "chief technology officer": "cto",
  "chief financial officer": "cfo",
  "vice president": "vp"
};

const DashboardAdministration = () => {
  const navigate = useNavigate();
  const user = useSelector((state) => state.auth.user);
  const employee = useSelector((state) => state.employeeDetails.employee);
  const [selectedPeriod, setSelectedPeriod] = useState("month");
  const [technologySection, setTechnologySection] = useState("overview");
  const [searchTerm, setSearchTerm] = useState("");

  const profile = useMemo(() => mergeSessionProfile(user, employee), [user, employee]);
  const position = (profile?.position || "").toLowerCase().trim();
  const isCEO = position === "ceo";
  const viewKey = LEADERSHIP_POSITIONS[position] ?? position;
  const isTechnologyDashboard = viewKey === "cto";
  const searchLabel = isTechnologyDashboard
    ? TECHNOLOGY_SECTIONS.find(({ id }) => id === technologySection).search
    : "Search insights, projects, and departments";
  const view = Object.hasOwn(LEADERSHIP_VIEWS, viewKey) ? LEADERSHIP_VIEWS[viewKey] : LEADERSHIP_VIEWS.executive;
  const executiveTitle = profile?.position || "Executive";

  const {
    data: employeeData,
    isLoading: employeesLoading,
    error: employeesError
  } = useEmployees();
  const employees = employeeData?.employees ?? EMPTY_EMPLOYEES;
  const employeeTotal = employeeData?.total ?? employees.length;

  const { data: projects = [], isLoading: projectsLoading } = useProjects();

  const { data: attendanceData = {}, isLoading: attendanceLoading } = useAttendanceSummary({
    startDate: new Date(new Date().setDate(new Date().getDate() - 30)).toISOString().split("T")[0],
    endDate: new Date().toISOString().split("T")[0]
  });
  const { data: leavesList = [] } = useLeaves();
  const { data: expensesList = [] } = useExpenses();

  const { data: kpiData = {}, isLoading: kpiLoading } = useExecutiveKPIs({ period: selectedPeriod });
  const { data: alertsData = { alerts: [], total: 0, critical: 0 } } = useCriticalAlerts();
  const { data: portfolioData = {}, isLoading: portfolioLoading } = useProjectPortfolio();
  const { data: departmentData = {}, isLoading: departmentLoading } = useDepartmentPerformance({ period: selectedPeriod });
  const { data: trendsData = {}, isLoading: trendsLoading } = useEmployeeTrends({ months: 12 });
  const { data: insightsData = { insights: [], summary: {} }, isLoading: insightsLoading } = useStrategicInsights();
  const { data: predictiveData = {}, isLoading: predictiveLoading } = usePredictiveAnalytics({ forecastMonths: 6 });

  React.useEffect(() => {
    if (employeesError) {
      handleApiError(employeesError, {
        context: "Administration Dashboard",
        showToast: employeesError.response?.status !== 401
      });
    }
  }, [employeesError]);

  const isLoading =
    employeesLoading || projectsLoading || attendanceLoading || kpiLoading;

  const totalEmployees = employeeTotal;
  const activeEmployees = employees.filter((emp) => emp.status === "active" || emp.active).length;
  const totalProjects = projects.length;
  const activeProjects = projects.filter((proj) => proj.status === "active" || proj.status === "in-progress").length;
  const attendanceRate = Math.round(attendanceData?.attendanceRate || 0);
  const kpis = kpiData || {};
  const alerts = alertsData?.alerts || [];
  const portfolio = portfolioData || {};

  const departmentHeadcount = useMemo(() => {
    const map = new Map();
    for (const emp of employees) {
      const raw = emp.department ?? emp.departmentName ?? "";
      const label = String(raw).trim() || "Unassigned";
      map.set(label, (map.get(label) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  }, [employees]);

  const maxDeptCount = departmentHeadcount[0]?.[1] || 1;

  const projectStatusBreakdown = useMemo(() => {
    const map = new Map();
    for (const p of projects) {
      const raw = p.status != null ? String(p.status) : "unspecified";
      const key = raw.trim() || "unspecified";
      map.set(key, (map.get(key) || 0) + 1);
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [projects]);

  const leavesArray = Array.isArray(leavesList) ? leavesList : [];
  const pendingLeaveCount = leavesArray.filter(
    (lv) => String(lv?.status || "").toLowerCase() === "pending"
  ).length;

  const expensesArray = Array.isArray(expensesList) ? expensesList : [];
  const pendingExpenseCount = expensesArray.filter(
    (ex) => String(ex?.status || "").toLowerCase() === "pending"
  ).length;

  const formatProjectStatusLabel = (status) => formatStatusLabel(status || 'unspecified');

  const displayName = profile?.name || user?.name || user?.username || executiveTitle;
  const greeting = `${getTimeGreeting()}, ${displayName}`;

  if (isLoading) return <LoadingSpinner message="Loading administration dashboard..." />;

  const inactiveCount = Math.max(0, totalEmployees - activeEmployees);

  const kpiCards = [
    {
      id: "headcount",
      label: "Total Headcount",
      value: totalEmployees.toLocaleString("en-IN"),
      sub:
        inactiveCount > 0
          ? `${activeEmployees.toLocaleString("en-IN")} active · ${inactiveCount} inactive / other`
          : `${activeEmployees.toLocaleString("en-IN")} active`
    },
    {
      id: "completion",
      label: "Project Completion",
      value: `${kpis.projects?.completionRate || 0}%`,
      sub: `${activeProjects} active / in progress`
    },
    isCEO
      ? {
          id: "attendance",
          label: "Attendance (30d)",
          value: `${attendanceRate}%`,
          sub: "Org-wide punctuality signal"
        }
      : {
          id: "utilization",
          label: "Workforce utilization",
          value: `${kpis.employees?.utilizationRate ?? "—"}${kpis.employees?.utilizationRate != null ? "%" : ""}`,
          sub: "From executive KPIs"
        }
  ];

  const employeeGrowth = (trendsData?.trends?.employeeGrowth || []).slice(-6);
  const maxHeadcount = Math.max(1, ...employeeGrowth.map((point) => Number(point.count) || 0));
  const tickInterval = Math.ceil(maxHeadcount / 4);
  const chartTicks = [4, 3, 2, 1, 0].map((step) => step * tickInterval);
  const executiveInsights = (insightsData?.insights || []).slice(0, 4);
  const normalizedSearch = searchTerm.trim().toLowerCase();
  const filteredInsights = executiveInsights.filter((insight) => {
    if (!normalizedSearch) return true;
    const title = String(insight?.title || "").toLowerCase();
    const message = String(insight?.message || "").toLowerCase();
    return title.includes(normalizedSearch) || message.includes(normalizedSearch);
  });
  const filteredProjects = (portfolio?.recentProjects || []).filter((project) => {
    if (!normalizedSearch) return true;
    const name = String(project?.name || "").toLowerCase();
    const manager = String(project?.managerName || "").toLowerCase();
    return name.includes(normalizedSearch) || manager.includes(normalizedSearch);
  });
  const filteredDepartments = (departmentData?.departments || []).filter((dept) => {
    if (!normalizedSearch) return true;
    return String(dept?.name || "").toLowerCase().includes(normalizedSearch);
  });

  const handleScheduleBoardMeeting = () => {
    navigate("/calendar-management");
    toast.info("Opening calendar management to schedule the meeting.");
  };

  const handleDownloadExecutiveReport = () => {
    const reportRows = [
      ["Executive Dashboard Report"],
      [`Generated`, new Date().toLocaleString()],
      ["Period", selectedPeriod],
      [],
      ["Metric", "Value"],
      ["Total Headcount", totalEmployees],
      ["Active Employees", activeEmployees],
      ["Total Projects", totalProjects],
      ["Active Projects", activeProjects],
      ["Attendance Rate", `${attendanceRate}%`],
      ["Headcount Trend", predictiveData?.trends?.employees?.direction || "stable"]
    ];
    const csv = reportRows
      .map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(","))
      .join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `executive-report-${selectedPeriod}-${Date.now()}.csv`);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
    toast.success("Executive report downloaded.");
  };

  const handleInsightDetails = (insight) => {
    const combinedText = `${insight?.title || ""} ${insight?.message || ""}`.toLowerCase();
    if (combinedText.includes("attendance")) return navigate("/all-attendance-history");
    if (combinedText.includes("project")) return navigate("/projects");
    if (combinedText.includes("payroll")) return navigate("/admin-payroll");
    if (combinedText.includes("hire") || combinedText.includes("employee")) return navigate("/employees");
    toast.info("No dedicated detail route for this insight yet.");
  };

  const handleAllDepartments = () => {
    navigate("/organization/analytics");
  };

  const featuredMetric = kpiCards.find((card) => card.id === view.metric);
  const supportingMetrics = kpiCards.filter((card) => card.id !== view.metric);
  const showForecast = alerts.length > 0 || !predictiveLoading;
  const panels = {
    insights: (
      <section className="leadership-panel">
        <h2 className="mb-3 leadership-panel-title"><FiZap aria-hidden="true" />Key insights</h2>
        {insightsLoading ? (
          <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
        ) : (
          <div className="leadership-insights">
            {filteredInsights.map((insight, idx) => (
              <div
                key={`${insight.title}-${idx}`}
                className="leadership-insight"
              >
                <p className="break-words text-sm font-medium text-slate-800">{insight.message || insight.title}</p>
                <button
                  onClick={() => handleInsightDetails(insight)}
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:opacity-80"
                >
                  View details <FiArrowUpRight className="h-3 w-3" />
                </button>
              </div>
            ))}
            {filteredInsights.length === 0 && (
              <p className="text-xs text-slate-500">{normalizedSearch ? "No insights match your search." : "No strategic insights yet."}</p>
            )}
          </div>
        )}
      </section>
    ),
    trend: (
      <section className="leadership-panel">
        <h2 className="leadership-panel-title"><FiBarChart2 aria-hidden="true" />Headcount trend</h2>
        {trendsLoading ? (
          <div className="h-44 animate-pulse rounded-xl bg-slate-100" />
        ) : employeeGrowth.length > 0 ? (
          <div className="leadership-chart-frame">
            <div className="leadership-chart-axis" aria-hidden="true">
              {chartTicks.map((tick) => <span key={tick}>{tick}</span>)}
            </div>
            <ul className="leadership-chart" aria-label="Monthly employee counts">
              {employeeGrowth.map((point, idx) => {
                const count = Math.max(0, Number(point.count) || 0);
                return (
                  <li key={`${point.month}-${idx}`}>
                    <div className="leadership-chart-track">
                      <div className="leadership-chart-bar" style={{ height: `${count / chartTicks[0] * 100}%` }}>
                        <span className="leadership-chart-value">{count}</span>
                      </div>
                    </div>
                    <span className="leadership-chart-month">{point.month}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-slate-600">No headcount trend data available.</p>
        )}
      </section>
    ),
    departments: (
      <section className="leadership-panel">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="leadership-panel-title"><FiActivity aria-hidden="true" />Department health index</h2>
          <button
            onClick={handleAllDepartments}
            className="leadership-text-button"
          >
            All departments
          </button>
        </div>
        {departmentLoading ? (
          <div className="h-36 animate-pulse rounded-xl bg-slate-100" />
        ) : (
          <div className="space-y-3">
            {filteredDepartments.slice(0, 4).map((dept, idx) => {
              const score = Math.max(0, Math.min(100, dept.metrics?.performanceScore || 0));
              return (
                <div key={`${dept.name}-${idx}`}>
                  <div className="mb-1 flex items-center justify-between gap-2 break-words text-xs">
                    <span className="font-medium text-slate-700">{dept.name || "Unknown"}</span>
                    <span className="font-semibold text-slate-900">{score}% Health</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full rounded-full bg-emerald-500" style={{ width: `${score}%` }} />
                  </div>
                </div>
              );
            })}
            {filteredDepartments.length === 0 && (
              <p className="text-xs text-slate-500">{normalizedSearch ? "No departments match your search." : "No department performance data."}</p>
            )}
          </div>
        )}
      </section>
    ),
    projects: (
      <section className="leadership-panel">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="leadership-panel-title"><FiBriefcase aria-hidden="true" />Top performing projects</h2>
          <button onClick={() => navigate("/projects")} className="leadership-text-button">
            View all <FiArrowRight aria-hidden="true" />
          </button>
        </div>
        {portfolioLoading ? (
          <div className="h-36 animate-pulse rounded-xl bg-slate-100" />
        ) : (
          <div className="space-y-2">
            {filteredProjects.slice(0, 3).map((project, idx) => (
              <div key={`${project.name}-${idx}`} className="leadership-project-row">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="leadership-row-title">{project.name || "Untitled Project"}</p>
                    <p className="leadership-row-description">Lead: {project.managerName || "NA"}</p>
                  </div>
                  <span className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                    project.status === "completed" || project.status === "active"
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-amber-100 text-amber-700"
                  }`}>
                    {project.status || "at risk"}
                  </span>
                </div>
              </div>
            ))}
            {filteredProjects.length === 0 && (
              <p className="text-xs text-slate-500">{normalizedSearch ? "No projects match your search." : "No project records available."}</p>
            )}
          </div>
        )}
      </section>
    ),
    roster: (
      <section className="leadership-panel">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 leadership-panel-title">
            <FiLayers className="h-3.5 w-3.5 text-emerald-600" />
            Headcount by department
          </h2>
          <button
            type="button"
            onClick={() => navigate("/employees")}
            className="shrink-0 leadership-text-button"
          >
            Roster
          </button>
        </div>
        {departmentHeadcount.length === 0 ? (
          <p className="text-xs text-slate-500">No employee department data yet.</p>
        ) : (
          <ul className="space-y-2.5">
            {departmentHeadcount.map(([name, count]) => (
              <li key={name}>
                <div className="mb-1 flex items-center justify-between gap-2 break-words text-xs">
                  <span className="font-medium text-slate-700">{name}</span>
                  <span className="shrink-0 tabular-nums text-slate-600">
                    {count}{" "}
                    <span className="text-slate-400">
                      ({totalEmployees > 0 ? Math.round((count / totalEmployees) * 100) : 0}%)
                    </span>
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full rounded-full bg-emerald-500 transition-[width]"
                    style={{ width: `${Math.min(100, Math.round((count / maxDeptCount) * 100))}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    ),
    portfolio: (
      <section className="leadership-panel">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-1.5 leadership-panel-title">
            <FiBriefcase className="h-3.5 w-3.5 text-emerald-600" />
            Project portfolio mix
          </h2>
          <button
            type="button"
            onClick={() => navigate("/projects")}
            className="shrink-0 leadership-text-button"
          >
            Projects
          </button>
        </div>
        {projectStatusBreakdown.length === 0 ? (
          <p className="text-xs text-slate-500">No projects on record.</p>
        ) : (
          <ul className="space-y-1.5">
            {projectStatusBreakdown.map(([status, count]) => (
              <li
                key={status}
                className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-1.5 text-xs"
              >
                <span className="font-medium text-slate-800">{formatProjectStatusLabel(status)}</span>
                <span className="font-semibold text-emerald-700">{count}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    ),
    approvals: (
      <section className="leadership-panel">
        <h2 className="mb-1 inline-flex items-center gap-1.5 leadership-panel-title">
          <FiZap className="h-3.5 w-3.5 text-amber-500" />
          Decisions &amp; approvals
        </h2>
        <p className="mb-3 text-[11px] text-slate-500">
          Pending leave requests and expenses.
        </p>
        <div aria-label="Approval shortcuts" className="grid grid-cols-1 gap-2">
          <button
            type="button"
            onClick={() => navigate("/leave-management")}
            className="flex min-h-[44px] min-w-0 items-center justify-between gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-2 text-left text-xs sm:px-2.5 transition hover:border-emerald-200 hover:bg-emerald-50/50"
          >
            <span className="flex items-center gap-1.5 font-medium text-slate-800">
              <FiCalendar className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              Pending leave approvals
            </span>
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
              {pendingLeaveCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/dashboard/finance")}
            className="flex min-h-[44px] min-w-0 items-center justify-between gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-2 text-left text-xs sm:px-2.5 transition hover:border-emerald-200 hover:bg-emerald-50/50"
          >
            <span className="flex items-center gap-1.5 font-medium text-slate-800">
              <FiDollarSign className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              Expenses (finance)
            </span>
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
              {pendingExpenseCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => navigate("/admin/pending-approvals")}
            className="flex min-h-[44px] min-w-0 items-center justify-between gap-1 rounded-lg border border-slate-200 bg-white px-1.5 py-2 text-left text-xs sm:px-2.5 transition hover:border-emerald-200 hover:bg-emerald-50/50"
          >
            <span className="flex items-center gap-1.5 font-medium text-slate-800">
              <FiClipboard className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
              Full approvals queue
            </span>
            <FiArrowUpRight className="h-3.5 w-3.5 text-slate-400" />
          </button>
        </div>
        {pendingLeaveCount === 0 && pendingExpenseCount === 0 && (
          <p className="mt-2 text-[11px] text-slate-500">
            No pending leaves or expenses in the loaded lists. Use the queue for workflow approvals.
          </p>
        )}
      </section>
    ),
    forecast: (
      <section className="leadership-panel">
        <h2 className="mb-2 leadership-panel-title"><FiLayers aria-hidden="true" />Forecast snapshot</h2>
        {predictiveLoading ? (
          <div className="h-28 animate-pulse rounded-xl bg-slate-100" />
        ) : (
          <div className="space-y-1.5 text-xs">
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
              <span className="text-slate-600">Headcount trend</span>
              <span className="leadership-forecast-tag">
                {formatUiLabel(predictiveData.trends?.employees?.direction || "stable")}
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-2.5 py-1.5">
              <span className="text-slate-600">Attendance (30d)</span>
              <span className="inline-flex items-center gap-1 font-semibold text-slate-900">
                <FiCalendar className="h-3 w-3" />
                {attendanceRate}%
              </span>
            </div>
            <div className="flex items-center justify-between rounded-lg bg-emerald-50 px-2.5 py-1.5">
              <span className="text-emerald-700">Operational health</span>
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                <FiTrendingUp className="h-3 w-3" />
                Stable
              </span>
            </div>
          </div>
        )}
      </section>
    ),
  };
  const [firstPanel, ...remainingPanels] = view.panels.filter((panel) => panel !== "forecast" || showForecast);

  return (
    <div className={`leadership-dashboard${isTechnologyDashboard ? " leadership-dashboard--cto" : ""}`}>
      <AnnouncementBanner />
      <div className="page-shell">
        <div className="page-shell-inner">
          <div className="leadership-content">
            <header className="leadership-header">
              <div className="min-w-0">
                <div className="leadership-context">
                  <span>{formatUiLabel(executiveTitle)}</span>
                  <time dateTime={format(new Date(), "yyyy-MM-dd")}>{format(new Date(), "dd MMM yyyy")}</time>
                </div>
                <h1>{view.title}</h1>
                <p className="leadership-greeting">{greeting}</p>
              </div>
              <div className="leadership-header-actions">
                <label className="leadership-search">
                  <FiSearch aria-hidden="true" />
                  <span className="sr-only">{searchLabel}</span>
                  <input type="search" value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder={searchLabel} />
                </label>
                <button type="button" className="leadership-icon-button" onClick={() => navigate("/helpdesk")} aria-label="HR helpdesk">
                  <FiHeadphones aria-hidden="true" />
                </button>
              </div>
            </header>

            <section aria-label="Dashboard controls" className="leadership-tools">
              <div className="leadership-tools-row">
                <div role="group" aria-label="Reporting period" className="leadership-periods">
                  {["week", "month", "quarter", "year"].map((period) => (
                    <button key={period} type="button" aria-pressed={selectedPeriod === period} onClick={() => setSelectedPeriod(period)}>
                      {formatUiLabel(period)}
                    </button>
                  ))}
                </div>

              </div>
              <div className="leadership-actions">
                <button type="button" className="leadership-button leadership-button-primary" aria-label="Download executive report" onClick={handleDownloadExecutiveReport}>
                  <FiDownload aria-hidden="true" />
                  <span className="leadership-action-label">Download executive report</span>
                  <span className="leadership-action-label-short" aria-hidden="true">Export report</span>
                </button>
                <button type="button" className="leadership-button" aria-label="Schedule board meeting" onClick={handleScheduleBoardMeeting}>
                  <FiCalendar aria-hidden="true" />
                  <span className="leadership-action-label">Schedule board meeting</span>
                  <span className="leadership-action-label-short" aria-hidden="true">Board meeting</span>
                </button>
                {isCEO && (
                  <>
                    <button type="button" className="leadership-button" onClick={() => navigate("/admin/pending-approvals")}>
                      <FiClipboard aria-hidden="true" /> Approvals queue
                    </button>
                    <button type="button" className="leadership-button" onClick={() => navigate("/organization/analytics")}>
                      <FiBarChart2 aria-hidden="true" /> Organization analytics
                    </button>
                  </>
                )}
              </div>
            </section>

            {isTechnologyDashboard && (
              <div className="leadership-technology-navigation" role="group" aria-label="Technology dashboard views">
                {TECHNOLOGY_SECTIONS.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" aria-pressed={technologySection === id} onClick={() => {
                    if (technologySection !== id) {
                      setTechnologySection(id);
                      setSearchTerm("");
                    }
                  }}>
                    <Icon aria-hidden="true" />
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="leadership-sections">
              <section aria-label="Key metrics" className="leadership-metrics">
                {[featuredMetric, ...supportingMetrics].map((card) => {
                  const Icon = METRIC_ICONS[card.id];
                  return (
                  <article key={card.id} className={`leadership-metric ${card === featuredMetric ? "leadership-metric-featured" : ""}`}>
                    <span className="leadership-metric-icon" aria-hidden="true"><Icon /></span>
                    <div className="leadership-metric-copy">
                      <h2>{card.label}</h2>
                      <p className="leadership-metric-value">{card.value}</p>
                      <p className="leadership-metric-caption">{card.sub}</p>
                    </div>
                  </article>
                  );
                })}
              </section>

              {(!isTechnologyDashboard || technologySection === "overview") && (
                <div className="leadership-overview">
                  {panels[firstPanel]}
                  <aside className="leadership-panel" aria-label="Critical alerts">
                    <div className="leadership-side-section">
                      <h2 className="leadership-panel-title"><FiAlertTriangle aria-hidden="true" />Critical alerts</h2>
                      <div className="space-y-1.5">
                        {alerts.slice(0, 4).map((alert, idx) => (
                          <button
                            key={`${alert.title}-${idx}`}
                            onClick={() => alert.action && navigate(alert.action)}
                            type="button"
                            className="leadership-alert-row"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="leadership-row-title">{alert.title || "Alert"}</p>
                              <p className="leadership-row-description">{alert.message || "Action required."}</p>
                            </div>
                            {alert.action && <FiChevronRight className="shrink-0" aria-hidden="true" />}
                          </button>
                        ))}
                        {alerts.length === 0 && (
                          <p className="text-xs text-slate-500">No critical alerts at the moment.</p>
                        )}
                      </div>
                    </div>
                  </aside>
                </div>
              )}

              {isCEO && (
                <section className="leadership-panel">
                  <h2 className={`mb-2 ${UI_FORM_LABEL_CLASS}`}>Punch in / punch out</h2>
                  <AttendanceBox variant="dashboard" />
                </section>
              )}

              {isTechnologyDashboard && technologySection === "analytics" && (
                <div className="leadership-technology-row leadership-technology-row--thirds">
                  {panels.insights}
                  {panels.trend}
                  {showForecast && panels.forecast}
                </div>
              )}
              {isTechnologyDashboard && technologySection === "operations" && (
                <div className="leadership-technology-row leadership-technology-row--operations">
                  {panels.roster}
                  {panels.departments}
                  <div className="leadership-technology-actions">
                    {panels.portfolio}
                    {panels.approvals}
                  </div>
                </div>
              )}
              {!isTechnologyDashboard && (
                <div className="leadership-detail-grid">
                  {panels.insights}
                  {remainingPanels.map((panel) => <React.Fragment key={panel}>{panels[panel]}</React.Fragment>)}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default DashboardAdministration;
