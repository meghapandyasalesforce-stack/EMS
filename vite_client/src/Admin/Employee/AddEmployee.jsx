import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useNavigate, Navigate, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { createEmployee } from '../../context/employeeSlice';
import { checkAuthSession } from '../../context/Auth/authSlice';
import { fetchEmployeeOwnInfo, setEmployeeProfile } from '../../context/employeeDetailsSlice';
import { toast } from 'react-toastify';
import axios from '../../utils/axios';
import ReplaceProfileConfirmModal from '../../components/ReplaceProfileConfirmModal';
import ElevatedRoleConfirmModal from '../../components/ElevatedRoleConfirmModal';
import { DEFAULT_SYSTEM_ROLE, SYSTEM_ROLE_IDS } from '../../utils/systemRoles';
import useSuggestedSystemRole from '../../Hooks/useSuggestedSystemRole';
import useAuthPermissions from '../../Hooks/useAuthPermissions';
import { PERMISSIONS } from '../../utils/permissions';
import { getDefaultDashboardRoute } from '../../utils/dashboardRedirect';
import {
    getCredentialsForAdminEmail,
    isOrgAdminEmail,
    resolveOrgAdminEmail,
} from '../../utils/orgAdminCredentials';
import {
    getRoleLabel,
    getRoleMismatch,
    isElevatedSystemRole,
} from '../../utils/systemRoleHelpers';
import { getSystemRoleHome } from '../../utils/systemRoleHome';
import useOrgStructureCatalog from '../../Hooks/useOrgStructureCatalog';
import { EMPLOYEE_DEPARTMENTS, EMPLOYEE_JOB_TITLES, EMPLOYEE_POSITIONS } from './employeeWorkOptions';
import '../../styles/directoryUI.css';

const VISIBLE_STEPS = [
    { id: 'personal', label: 'Personal' },
    { id: 'job', label: 'Job details' },
    { id: 'profile', label: 'Additional details' },
    { id: 'review', label: 'Review' },
];

const inputClass = 'emp-add-input';
const selectClass = inputClass;
const BUILT_IN_ROLE_OPTIONS = [
    { id: SYSTEM_ROLE_IDS.EMPLOYEE, label: 'Employee' },
    { id: SYSTEM_ROLE_IDS.LINE_MANAGER, label: 'Line Manager' },
    { id: SYSTEM_ROLE_IDS.PROJECT_MANAGER, label: 'Project Manager' },
    { id: SYSTEM_ROLE_IDS.HR_EXECUTIVE, label: 'HR Executive' },
    { id: SYSTEM_ROLE_IDS.HR_MANAGER, label: 'HR Manager' },
    { id: SYSTEM_ROLE_IDS.PAYROLL_ADMIN, label: 'Payroll Admin' },
    { id: SYSTEM_ROLE_IDS.EXECUTIVE, label: 'Executive' },
];

const OTHER_WORK_OPTION = 'other';
const workFields = {
    departmentId: { field: 'department', label: 'department', defaults: EMPLOYEE_DEPARTMENTS },
    jobRoleId: { field: 'jobTitle', label: 'job role', defaults: EMPLOYEE_JOB_TITLES },
    designationId: { field: 'position', label: 'designation', defaults: EMPLOYEE_POSITIONS },
};

function getWorkOptions(records, defaults) {
    const catalogNames = new Set(records.map(({ name }) => name.trim().toLowerCase()));
    return [
        ...records.map(({ _id, name }) => ({ value: _id, label: name, id: _id })),
        ...defaults
            .filter((name) => !catalogNames.has(name.toLowerCase()))
            .map((name) => ({ value: `name:${name}`, label: name })),
        { value: OTHER_WORK_OPTION, label: 'Other' },
    ];
}

function ResponsiveSelect({ name, value, onChange, required, disabled, options, placeholder }) {
    const rootRef = useRef(null);
    const [open, setOpen] = useState(false);
    const [menuStyle, setMenuStyle] = useState(null);
    const selected = options.find((option) => String(option.value) === String(value));

    const placeMenu = useCallback(() => {
        const rect = rootRef.current?.getBoundingClientRect();
        if (!rect) return;
        const gap = 4;
        const spaceBelow = window.innerHeight - rect.bottom - gap - 8;
        const spaceAbove = rect.top - gap - 8;
        const openUp = spaceBelow < 160 && spaceAbove > spaceBelow;
        const maxHeight = Math.max(120, Math.min(240, openUp ? spaceAbove : spaceBelow));
        setMenuStyle({
            position: 'fixed',
            left: rect.left,
            width: rect.width,
            maxHeight,
            zIndex: 110,
            ...(openUp
                ? { bottom: window.innerHeight - rect.top + gap }
                : { top: rect.bottom + gap }),
        });
    }, []);

    useEffect(() => {
        if (!open) return undefined;
        placeMenu();
        const close = () => setOpen(false);
        const onPointer = (event) => {
            if (!rootRef.current?.contains(event.target)) close();
        };
        window.addEventListener('resize', placeMenu);
        window.addEventListener('scroll', placeMenu, true);
        document.addEventListener('pointerdown', onPointer);
        return () => {
            window.removeEventListener('resize', placeMenu);
            window.removeEventListener('scroll', placeMenu, true);
            document.removeEventListener('pointerdown', onPointer);
        };
    }, [open, placeMenu]);

    return (
        <div ref={rootRef} className="relative min-w-0 w-full flex-1">
            <button
                type="button"
                disabled={disabled}
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-required={required || undefined}
                onClick={() => {
                    if (disabled) return;
                    setOpen((current) => !current);
                }}
                className={`${selectClass} flex items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60`}
            >
                <span className={`truncate ${selected ? 'text-[var(--dir-on,#111c2d)]' : 'text-[var(--dir-outline,#6d7a73)]'}`}>
                    {selected?.label || placeholder}
                </span>
                <svg className="h-4 w-4 shrink-0 text-[var(--dir-outline,#6d7a73)]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                    <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd" />
                </svg>
            </button>
            {open && menuStyle ? (
                <ul
                    role="listbox"
                    style={menuStyle}
                    className="overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-xl"
                >
                    <li>
                        <button
                            type="button"
                            role="option"
                            aria-selected={!value}
                            className="block w-full px-3 py-2.5 text-left text-sm text-slate-500 hover:bg-slate-50"
                            onClick={() => {
                                onChange({ target: { name, value: '' } });
                                setOpen(false);
                            }}
                        >
                            {placeholder}
                        </button>
                    </li>
                    {options.map((option) => {
                        const isSelected = String(option.value) === String(value);
                        return (
                            <li key={option.value}>
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected={isSelected}
                                    className={`block w-full break-words px-3 py-2.5 text-left text-sm ${
                                        isSelected ? 'bg-emerald-50 font-medium text-emerald-800' : 'text-slate-800 hover:bg-slate-50'
                                    }`}
                                    onClick={() => {
                                        onChange({ target: { name, value: option.value } });
                                        setOpen(false);
                                    }}
                                >
                                    {option.label}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : null}
        </div>
    );
}

function AddEmployee({ embedded = false, onClose, onCreated }) {
    const queryClient = useQueryClient();
    const [step, setStep] = useState(0);
    const [form, setForm] = useState({
        name: '',
        lastName: '',
        joiningDate: '',
        birthDate: '',
        gender: '',
        phone1: '',
        phone2: '',
        personalEmail: '',
        address: '',
        city: '',
        maritalStatus: '',
        spouseName: '',
        marriageDate: '',
        nationalIdType: '',
        nationalId: '',
        emergencyContactName: '',
        emergencyContactPhone: '',
        emergencyContactRelationship: '',
        bankName: '',
        accountName: '',
        accountNo: '',
        ifsc: '',
        panNumber: '',
        epfUan: '',
        taxRegime: '',
        department: '',
        departmentId: '',
        teamId: '',
        manager: '',
        assignedHrId: '',
        jobTitle: '',
        jobRoleId: '',
        jobCategory: '',
        email: '',
        password: '',
        position: '',
        designationId: '',
        locationId: '',
        employmentTypeId: '',
        workModeId: '',
        salary: '',
        systemRole: DEFAULT_SYSTEM_ROLE,
        onProbation: false,
        probationMonths: 6,
        shiftId: '',
    });
    const [shiftOptions, setShiftOptions] = useState([
        { key: 'shift1', name: 'Shift 1', startTime: '09:00', endTime: '17:00' },
        { key: 'shift2', name: 'Shift 2', startTime: '21:00', endTime: '06:00' },
    ]);
    const [roleCatalog, setRoleCatalog] = useState([]);
    const [roleCatalogError, setRoleCatalogError] = useState('');
    const [systemRoleManual, setSystemRoleManual] = useState(false);
    const [loadingRoles, setLoadingRoles] = useState(true);
    const [roleSuggestionReason, setRoleSuggestionReason] = useState(null);
    const [elevatedConfirmedForRole, setElevatedConfirmedForRole] = useState(null);
    const [showElevatedModal, setShowElevatedModal] = useState(false);
    const [pendingStepAdvance, setPendingStepAdvance] = useState(null);
    const [showReplaceModal, setShowReplaceModal] = useState(false);
    const [existingProfileToReplace, setExistingProfileToReplace] = useState(null);
    const [linkAsMyProfile, setLinkAsMyProfile] = useState(false);

    const dispatch = useDispatch();
    const navigate = useNavigate();
    const location = useLocation();
    const [error, setError] = useState('');
    const [managers, setManagers] = useState([]);
    const [hrRepresentatives, setHrRepresentatives] = useState(null);
    const [hrOptionsError, setHrOptionsError] = useState(false);
    const [loadingManagers, setLoadingManagers] = useState(false);
    const employeeStatus = useSelector((state) => state.employees.status);
    const employeeError = useSelector(state => state.employees.error);
    const user = useSelector((state) => state.auth?.user);
    const employee = useSelector((state) => state.employeeDetails?.employee);
    const { isOrgOwner, isHrManager, isHrExecutive, hasPermission } = useAuthPermissions();
    const canAddEmployee =
        isOrgOwner ||
        isHrManager ||
        isHrExecutive ||
        hasPermission(PERMISSIONS.EMPLOYEE_CREATE);
    const canAssignHr = isOrgOwner || isHrManager ||
        (isHrExecutive && hasPermission(PERMISSIONS.EMPLOYEE_EDIT_SENSITIVE));
    const primaryHr = hrRepresentatives?.length === 1
        ? hrRepresentatives[0]
        : hrRepresentatives?.find((hr) => hr.id === form.assignedHrId);

    useEffect(() => {
        if (!canAssignHr) return undefined;
        let current = true;
        axios.get('/v1/admin/employee/hr-representatives').then(({ data }) => {
            if (current) setHrRepresentatives(data.representatives ?? []);
        }).catch(() => {
            if (current) setHrOptionsError(true);
        });
        return () => { current = false; };
    }, [canAssignHr]);

    const permissionFlags = useMemo(() => ({ isOrgOwner }), [isOrgOwner]);

    const adminEmail = useMemo(
        () => (isOrgOwner ? resolveOrgAdminEmail(user, permissionFlags) : ''),
        [user, permissionFlags, isOrgOwner]
    );
    const usingAdminEmail =
        isOrgOwner && isOrgAdminEmail(form.email, user, permissionFlags);

    useEffect(() => {
        if (isOrgOwner && usingAdminEmail) {
            setLinkAsMyProfile(true);
        }
    }, [isOrgOwner, usingAdminEmail]);

    const getDashboardRoute = useMemo(() => {
        const userRole = user?.role || employee?.role || localStorage.getItem('role');
        const department = (user?.department || employee?.department || '').toLowerCase().trim();
        const jobTitle = (user?.jobTitle || employee?.jobTitle || '').toLowerCase().trim();
        const position = (user?.position || employee?.position || '').toLowerCase().trim();

        if (userRole === 'admin') return '/dashboard-admin';

        const isHR =
            department === 'hr' ||
            department.includes('hr') ||
            department.includes('human resource') ||
            jobTitle.includes('hr manager') ||
            jobTitle.includes('human resource') ||
            jobTitle.includes('hr') ||
            position.includes('hr manager') ||
            (position.includes('hr') && position.includes('manager'));

        if (isHR) return '/dashboard-hr';
        return '/dashboard-admin';
    }, [user, employee]);

    const [customWorkFields, setCustomWorkFields] = useState({});
    const { catalog, loading: catalogLoading } = useOrgStructureCatalog(form.departmentId || null);

    const filteredJobRoles = useMemo(() => {
        const roles = catalog.jobRoles || [];
        return roles.filter(
            (r) =>
                !Array.isArray(r.departmentIds) ||
                r.departmentIds.length === 0 ||
                r.departmentIds.some((id) => String(id) === String(form.departmentId))
        );
    }, [catalog.jobRoles, form.departmentId]);

    const filteredTeams = useMemo(() => {
        if (!form.departmentId) return catalog.teams || [];
        return (catalog.teams || []).filter(
            (t) => String(t.departmentId) === String(form.departmentId)
        );
    }, [catalog.teams, form.departmentId]);

    const selectedDepartmentName = useMemo(() => {
        const d = (catalog.departments || []).find((x) => String(x._id) === String(form.departmentId));
        return d?.name || form.department.trim();
    }, [catalog.departments, form.departmentId, form.department]);

    const selectedJobRoleName = useMemo(() => {
        const r = filteredJobRoles.find((x) => String(x._id) === String(form.jobRoleId));
        return r?.name || form.jobTitle.trim();
    }, [filteredJobRoles, form.jobRoleId, form.jobTitle]);

    const selectedDesignationName = useMemo(() => {
        const d = (catalog.designations || []).find((x) => String(x._id) === String(form.designationId));
        return d?.name || form.position.trim();
    }, [catalog.designations, form.designationId, form.position]);
    const jobCategories = [
        'Information Technology', 'Human Resources', 'Finance', 'Marketing', 'Sales', 'Operations',
        'Customer Service', 'Research and Development', 'Engineering', 'Legal', 'Administration',
        'Management', 'Design', 'Product Management', 'Salesforce',
    ];

    const fetchManagers = useCallback(async () => {
        try {
            setLoadingManagers(true);
            const response = await axios.get('/v1/admin/employee/managers?limit=500', { withCredentials: true });
            const data = response.data;
            const list = Array.isArray(data?.data) ? data.data : (Array.isArray(data) ? data : []);
            setManagers(list);
            if (list.length === 0) {
                setForm((prev) => ({ ...prev, manager: 'Admin' }));
            } else {
                setForm((prev) =>
                    prev.manager === 'CEO' || prev.manager === 'Admin' ? { ...prev, manager: '' } : prev
                );
            }
        } catch {
            setManagers([]);
            setForm((prev) => ({ ...prev, manager: 'Admin' }));
        } finally {
            setLoadingManagers(false);
        }
    }, []);

    useEffect(() => {
        fetchManagers();
    }, [fetchManagers]);

    useEffect(() => {
        const prefill = location.state?.quickPrefill;
        if (!prefill || typeof prefill !== 'object') return undefined;
        setForm((prev) => ({
            ...prev,
            name: prefill.name ? String(prefill.name) : prev.name,
            jobTitle: prefill.jobTitle ? String(prefill.jobTitle) : prev.jobTitle,
            department: prefill.department ? String(prefill.department) : prev.department,
            joiningDate: prefill.joiningDate ? String(prefill.joiningDate) : prev.joiningDate,
        }));
        navigate(location.pathname, { replace: true, state: {} });
        return undefined;
    }, [location.state, location.pathname, navigate]);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const res = await axios.get('/v1/admin/attendance-rules/shifts', { withCredentials: true });
                const data = res.data?.data || res.data || {};
                const list = Array.isArray(data.shifts) && data.shifts.length
                    ? data.shifts
                    : [
                        { key: 'shift1', name: 'Shift 1', ...(data.shift1 || {}) },
                        { key: 'shift2', name: 'Shift 2', ...(data.shift2 || {}) },
                    ];
                if (!cancelled && list.length) {
                    setShiftOptions(list.map((s) => ({
                        key: s.key || (s.name === 'Shift 2' ? 'shift2' : 'shift1'),
                        name: s.name || 'Shift',
                        startTime: s.startTime || '',
                        endTime: s.endTime || '',
                    })));
                }
            } catch {
                // keep defaults
            }
        })();
        return () => { cancelled = true; };
    }, []);

    const selectedShiftLabel = useMemo(() => {
        if (!form.shiftId) return 'No Shift';
        const s = shiftOptions.find((x) => x.key === form.shiftId);
        if (!s) return form.shiftId || 'No Shift';
        return `${s.name}${s.startTime && s.endTime ? ` (${s.startTime}–${s.endTime})` : ''}`;
    }, [shiftOptions, form.shiftId]);

    const { suggestion: suggestedRole, loading: suggestionLoading } = useSuggestedSystemRole(
        {
            department: selectedDepartmentName,
            jobTitle: selectedJobRoleName,
            position: selectedDesignationName,
        },
        { enabled: Boolean(selectedDepartmentName && selectedJobRoleName && selectedDesignationName) }
    );

    useEffect(() => {
        if (suggestionLoading || !selectedDepartmentName || !selectedJobRoleName || !selectedDesignationName) return;

        setRoleSuggestionReason(suggestedRole.reason);
        if (systemRoleManual) return;
        setForm((prev) =>
            prev.systemRole === suggestedRole.systemRoleId
                ? prev
                : { ...prev, systemRole: suggestedRole.systemRoleId }
        );
    }, [
        suggestedRole,
        suggestionLoading,
        selectedDepartmentName,
        selectedJobRoleName,
        selectedDesignationName,
        systemRoleManual,
    ]);

    const resolveSystemRole = useCallback(
        () => form.systemRole || suggestedRole.systemRoleId || DEFAULT_SYSTEM_ROLE,
        [form.systemRole, suggestedRole.systemRoleId]
    );

    const roleMismatch = useMemo(
        () =>
            getRoleMismatch({
                department: selectedDepartmentName,
                jobTitle: selectedJobRoleName,
                position: selectedDesignationName,
                systemRoleId: form.systemRole,
                suggestedRoleId: suggestedRole.systemRoleId,
                suggestedReason: suggestedRole.reason,
            }),
        [selectedDepartmentName, selectedJobRoleName, selectedDesignationName, form.systemRole, suggestedRole]
    );

    const selectedRoleLabel = getRoleLabel(form.systemRole, roleCatalog);

    const managerLabel = useMemo(() => {
        if (!form.manager) return '—';
        if (form.manager === 'CEO' || form.manager === 'Admin') return 'Admin (organization root)';
        const match = managers.find(
            (mgr) => String(mgr._id) === String(form.manager) || mgr.employeeId === form.manager
        );
        if (match) {
            return `${match.name}${match.lastName ? ` ${match.lastName}` : ''}`.trim();
        }
        return form.manager;
    }, [form.manager, managers]);

    const loadRoleCatalog = useCallback(async () => {
        setLoadingRoles(true);
        setRoleCatalogError('');
        try {
            const res = await axios.get('/v1/admin/platform-roles/catalog', { withCredentials: true });
            const catalog = res.data?.data?.catalog ?? res.data?.catalog;
            const roles = Array.isArray(catalog) ? catalog.filter((role) => role?.id && role?.label) : [];
            setRoleCatalog(roles.length ? roles : BUILT_IN_ROLE_OPTIONS);
        } catch (err) {
            if ([401, 403].includes(err.response?.status)) {
                setRoleCatalog([]);
                setRoleCatalogError(err.response.status === 401
                    ? 'Sign in again to load access options.'
                    : 'Your account could not load access options. Check your permissions and retry.');
            } else {
                setRoleCatalog(BUILT_IN_ROLE_OPTIONS);
            }
        } finally {
            setLoadingRoles(false);
        }
    }, []);

    useEffect(() => {
        if (canAddEmployee) loadRoleCatalog();
    }, [canAddEmployee, loadRoleCatalog]);

    useEffect(() => {
        const onFocus = () => fetchManagers();
        window.addEventListener('focus', onFocus);
        return () => window.removeEventListener('focus', onFocus);
    }, [fetchManagers]);

    const handleChange = (e) => {
        const { name, value } = e.target;

        if (name === 'email') {
            setForm((prev) => {
                const next = { ...prev, email: value };
                const { password } = getCredentialsForAdminEmail(value, user, permissionFlags);
                if (isOrgAdminEmail(value, user, permissionFlags) && password) {
                    next.password = password;
                } else if (
                    !isOrgAdminEmail(value, user, permissionFlags) &&
                    isOrgAdminEmail(prev.email, user, permissionFlags)
                ) {
                    next.password = '';
                }
                return next;
            });
            return;
        }

        if (Object.hasOwn(workFields, name)) {
            const { field, defaults } = workFields[name];
            const records = name === 'departmentId' ? catalog.departments
                : name === 'jobRoleId' ? filteredJobRoles
                    : catalog.designations;
            const option = getWorkOptions(records || [], defaults)
                .find((entry) => String(entry.value) === String(value));
            const isCustom = value === OTHER_WORK_OPTION;
            setSystemRoleManual(false);
            setCustomWorkFields((prev) => ({
                ...prev,
                [name]: isCustom,
                ...(name === 'departmentId' ? { jobRoleId: false } : {}),
            }));
            setForm((prev) => ({
                ...prev,
                [name]: option?.id || '',
                [field]: isCustom ? '' : option?.label || '',
                ...(name === 'departmentId' ? { teamId: '', jobRoleId: '', jobTitle: '' } : {}),
            }));
            return;
        }
        if (name === 'department' || name === 'jobTitle' || name === 'position') {
            setSystemRoleManual(false);
        }
        if (name === 'systemRole') {
            setSystemRoleManual(true);
            setForm((prev) => ({ ...prev, systemRole: value }));
            return;
        }

        setForm((prev) => ({ ...prev, [name]: value }));
    };

    const fillAdminCredentials = () => {
        if (!adminEmail) {
            toast.info('Admin email is not available in this session.');
            return;
        }
        const { email, password } = getCredentialsForAdminEmail(adminEmail, user, permissionFlags);
        setForm((prev) => ({
            ...prev,
            email,
            ...(password ? { password } : {}),
        }));
    };

    const validateStep = (stepIndex) => {
        if (stepIndex === 0) {
            if (!form.name.trim() || !form.email.trim()) {
                toast.error('Please fill in first name and email.');
                return false;
            }
            if (form.password && form.password.length < 8) {
                toast.error('Password must be at least 8 characters');
                return false;
            }
            return true;
        }

        if (stepIndex === 1) {
            if (!selectedDepartmentName || !selectedJobRoleName || !selectedDesignationName || !form.jobCategory || !form.salary) {
                toast.error('Please complete department, job role, designation, category, and salary.');
                return false;
            }
            if (loadingRoles || roleCatalogError) {
                toast.error(roleCatalogError || 'Wait for access options to load.');
                return false;
            }
            if (!form.systemRole) {
                toast.error('Please select Access & home screen (which dashboard they open).');
                return false;
            }
            if (managers.length > 0 && (!form.manager || !String(form.manager).trim())) {
                toast.error('Please select a manager.');
                return false;
            }
            if (form.onProbation) {
                const months = Number(form.probationMonths);
                if (!Number.isFinite(months) || months < 1 || months > 36) {
                    toast.error('Probation duration must be between 1 and 36 months.');
                    return false;
                }
            }
            return true;
        }

        return true;
    };

    const needsElevatedConfirm = (roleId = resolveSystemRole()) =>
        isElevatedSystemRole(roleId) && elevatedConfirmedForRole !== roleId;

    const requestElevatedConfirm = (onConfirmed) => {
        setPendingStepAdvance(() => onConfirmed);
        setShowElevatedModal(true);
    };

    const handleElevatedConfirm = () => {
        setElevatedConfirmedForRole(resolveSystemRole());
        setShowElevatedModal(false);
        pendingStepAdvance?.();
        setPendingStepAdvance(null);
    };

    const handleElevatedCancel = () => {
        setShowElevatedModal(false);
        setPendingStepAdvance(null);
    };

    const goNext = () => {
        if (!validateStep(step)) return;

        if (step === 1) {
            const roleToUse = resolveSystemRole();
            if (!roleToUse) {
                toast.error('Unable to determine system access from job details.');
                return;
            }
            if (form.systemRole !== roleToUse) {
                setForm((prev) => ({ ...prev, systemRole: roleToUse }));
            }
            if (needsElevatedConfirm(roleToUse)) {
                requestElevatedConfirm(() => setStep(2));
                return;
            }
        }

        setStep((prev) => Math.min(prev + 1, VISIBLE_STEPS.length - 1));
    };

    const goBack = () => {
        setError('');
        setStep((prev) => Math.max(prev - 1, 0));
    };

    const submitEmployee = async (skipElevatedCheck = false, confirmReplace = false) => {
        setError('');

        if (!validateStep(0) || !validateStep(1)) {
            toast.error('Please complete all required steps.');
            return;
        }

        const systemRole = resolveSystemRole();
        if (!systemRole) {
            toast.error('Unable to determine system access from job details.');
            return;
        }

        if (!skipElevatedCheck && needsElevatedConfirm(systemRole)) {
            requestElevatedConfirm(() => submitEmployee(true, confirmReplace));
            return;
        }

        const linkAsOrgOwnerMe = isOrgOwner && (usingAdminEmail || linkAsMyProfile);
        const payload = {
            ...form,
            assignedHrId: canAssignHr && hrRepresentatives?.length > 1 ? primaryHr?.id : undefined,
            department: selectedDepartmentName,
            jobTitle: selectedJobRoleName,
            position: selectedDesignationName,
            systemRole,
            confirmReplace,
            linkAsOrgOwnerMe,
            financialDetails: Object.fromEntries(
                ['bankName', 'accountName', 'accountNo', 'ifsc', 'panNumber', 'epfUan', 'taxRegime']
                    .filter((key) => form[key].trim())
                    .map((key) => [key, form[key].trim()])
            ),
            shiftId: form.shiftId || '',
            shiftName: form.shiftId
                ? (shiftOptions.find((s) => s.key === form.shiftId) || {}).name || ''
                : '',
        };
        // Omit empty optional ObjectIds so Mongoose never receives ""
        [
            'assignedHrId',
            'teamId',
            'locationId',
            'employmentTypeId',
            'workModeId',
            'departmentId',
            'jobRoleId',
            'designationId',
        ].forEach((key) => {
            if (!payload[key]) delete payload[key];
        });
        ['birthDate', 'marriageDate', 'joiningDate', 'gender', 'nationalIdType'].forEach((key) => {
            if (!payload[key]) delete payload[key];
        });
        const resultAction = await dispatch(createEmployee(payload));

        if (createEmployee.fulfilled.match(resultAction)) {
            queryClient.invalidateQueries({ queryKey: ['employees'] });
            const { linkedToExistingUser, updatedExistingProfile, linkMessage } = resultAction.payload;
            const roleMsg = `System access: ${selectedRoleLabel}.`;

            if (updatedExistingProfile) {
                toast.success(
                    `${linkMessage || 'Employee profile updated and linked to your admin login.'} ${roleMsg}`,
                    { autoClose: 6000 }
                );
            } else if (linkedToExistingUser) {
                toast.success(
                    `${linkMessage || 'Employee linked to existing login.'} ${roleMsg}`,
                    { autoClose: 6000 }
                );
            } else {
                toast.success(`Employee created successfully as ${selectedRoleLabel}.`, {
                    autoClose: 4000,
                });
            }

            if (linkedToExistingUser || updatedExistingProfile || linkAsOrgOwnerMe) {
                await dispatch(checkAuthSession());
                await dispatch(fetchEmployeeOwnInfo());
            }

            if (resultAction.payload?.employee) {
                dispatch(setEmployeeProfile(resultAction.payload.employee));
            }

            setExistingProfileToReplace(null);
            if (embedded) onCreated?.(resultAction.payload.employee);
            else navigate(getDashboardRoute);
        } else {
            const errPayload = resultAction.payload;
            const errorMsg =
                typeof errPayload === 'string'
                    ? errPayload
                    : errPayload?.message || 'Failed to create employee';

            if (errPayload?.code === 'PROFILE_EXISTS_REQUIRES_CONFIRMATION') {
                setExistingProfileToReplace(errPayload.existingProfile || null);
                setShowReplaceModal(true);
                return;
            }

            setError(errorMsg);
            toast.error(errorMsg, { autoClose: 5000 });
        }
    };

    const handleReplaceConfirm = () => {
        setShowReplaceModal(false);
        submitEmployee(true, true);
    };

    const handleReplaceCancel = () => {
        setShowReplaceModal(false);
        setExistingProfileToReplace(null);
    };

    const renderStepIndicator = () => (
        <div className="emp-add__steps" aria-label="Add employee steps">
            {VISIBLE_STEPS.map((item, index) => {
                const isActive = index === step;
                const isDone = index < step;
                return (
                    <React.Fragment key={item.id}>
                        <div className={`emp-add__step${isActive ? ' is-active' : ''}${isDone ? ' is-done' : ''}`}>
                            <span className="emp-add__step-num">{index + 1}</span>
                            <span className="emp-add__step-label">{item.label}</span>
                        </div>
                        {index < VISIBLE_STEPS.length - 1 ? <div className="emp-add__step-rule" aria-hidden="true" /> : null}
                    </React.Fragment>
                );
            })}
        </div>
    );

    const renderPersonalStep = () => (
        <div className="emp-add__grid">
            <div className="emp-add__field">
                <label className="emp-add__label" htmlFor="add-emp-name">First name *</label>
                <input
                    id="add-emp-name"
                    className={inputClass}
                    name="name"
                    placeholder="First name"
                    value={form.name}
                    onChange={handleChange}
                    required
                />
            </div>
            <div className="emp-add__field">
                <label className="emp-add__label" htmlFor="add-emp-lastName">Last name (optional)</label>
                <input
                    id="add-emp-lastName"
                    className={inputClass}
                    name="lastName"
                    placeholder="Last name (optional)"
                    value={form.lastName}
                    onChange={handleChange}
                />
            </div>
            <div className="emp-add__field">
                <label className="emp-add__label" htmlFor="add-emp-email">Work email *</label>
                <input
                    id="add-emp-email"
                    className={inputClass}
                    name="email"
                    placeholder="Work email"
                    type="email"
                    value={form.email}
                    onChange={handleChange}
                    required
                />
            </div>
            <div className="emp-add__field">
                <label className="emp-add__label" htmlFor="add-emp-password">Password (optional)</label>
                <input
                    id="add-emp-password"
                    className={inputClass}
                    name="password"
                    placeholder="Password (optional — auto-generated if empty)"
                    type="password"
                    minLength={8}
                    value={form.password}
                    onChange={handleChange}
                />
            </div>
            <div className="emp-add__field emp-add__field--full">
                {isOrgOwner && adminEmail ? (
                    <button
                        type="button"
                        onClick={fillAdminCredentials}
                        className="emp-add__btn emp-add__btn-ghost"
                        style={{ justifyContent: 'flex-start', paddingLeft: 0 }}
                    >
                        Use my admin email ({adminEmail})
                    </button>
                ) : null}
                {isOrgOwner && usingAdminEmail ? (
                    <p className="emp-add__hint is-ok">
                        Only your organization admin email can share login. One employee profile will link to your admin account (same email and password).
                    </p>
                ) : (
                    <p className="emp-add__hint">
                        Use a unique email for each employee. Leave password empty to auto-generate and email credentials to the new hire.
                    </p>
                )}
                {isOrgOwner ? (
                    <label className="emp-add__check" style={{ marginTop: '0.5rem' }}>
                        <input
                            type="checkbox"
                            checked={usingAdminEmail || linkAsMyProfile}
                            disabled={usingAdminEmail}
                            onChange={(event) => setLinkAsMyProfile(event.target.checked)}
                        />
                        <span>
                            Show this employee on my Me tab
                            {usingAdminEmail ? ' (always on when using your admin email)' : ''}
                        </span>
                    </label>
                ) : null}
            </div>
        </div>
    );

    const renderWorkField = (name, records, disabled) => {
        const { field, label, defaults } = workFields[name];
        const options = getWorkOptions(records || [], defaults);
        const isCustom = customWorkFields[name];
        const currentName = form[field];
        const selectedNameOption = options.find((option) =>
            !option.id && option.value !== OTHER_WORK_OPTION && option.label === currentName
        );
        const isPrefilledName = !form[name] && currentName && !selectedNameOption;
        const showCustom = isCustom || isPrefilledName;
        const customInputId = `add-emp-custom-${field}`;
        return (
            <div className="emp-add__field">
                <span className="emp-add__label">Select {label} *</span>
                <ResponsiveSelect
                    name={name}
                    value={showCustom ? OTHER_WORK_OPTION : form[name] || selectedNameOption?.value || ''}
                    onChange={handleChange}
                    required
                    disabled={disabled}
                    placeholder={`Select ${label}`}
                    options={options}
                />
                {showCustom && (
                    <>
                        <label className="emp-add__label" htmlFor={customInputId}>Custom {label} *</label>
                        <input
                            id={customInputId}
                            name={field}
                            className={inputClass}
                            value={currentName}
                            onChange={handleChange}
                            disabled={disabled}
                            required
                        />
                    </>
                )}
            </div>
        );
    };

    const renderJobStep = () => (
        <div className="space-y-4">
            {catalogLoading ? (
                <p className="emp-add__hint">Loading organization structure…</p>
            ) : null}
            <div className="emp-add__grid">
                <div className="emp-add__field">
                    <label className="emp-add__label" htmlFor="add-emp-joiningDate">Date of joining</label>
                    <input id="add-emp-joiningDate" name="joiningDate" type="date" className={inputClass} value={form.joiningDate} onChange={handleChange} />
                </div>
                {renderWorkField('departmentId', catalog.departments)}
                <div className="emp-add__field">
                    <span className="emp-add__label">Team (optional)</span>
                    <ResponsiveSelect
                        name="teamId"
                        value={form.teamId}
                        onChange={handleChange}
                        disabled={!form.departmentId}
                        placeholder="Team (optional)"
                        options={filteredTeams.map((team) => ({ value: team._id, label: team.name }))}
                    />
                </div>
                {renderWorkField('jobRoleId', filteredJobRoles, !selectedDepartmentName)}
                {renderWorkField('designationId', catalog.designations)}
                <div className="emp-add__field">
                    <span className="emp-add__label">Employment type (optional)</span>
                    <ResponsiveSelect
                        name="employmentTypeId"
                        value={form.employmentTypeId}
                        onChange={handleChange}
                        placeholder="Employment type (optional)"
                        options={(catalog.employmentTypes || []).map((et) => ({ value: et._id, label: et.name }))}
                    />
                </div>
                <div className="emp-add__field">
                    <span className="emp-add__label">Work mode (optional)</span>
                    <ResponsiveSelect
                        name="workModeId"
                        value={form.workModeId}
                        onChange={handleChange}
                        placeholder="Work mode (optional)"
                        options={(catalog.workModes || []).map((wm) => ({ value: wm._id, label: wm.name }))}
                    />
                </div>
                <div className="emp-add__field">
                    <span className="emp-add__label">Location (optional)</span>
                    <ResponsiveSelect
                        name="locationId"
                        value={form.locationId}
                        onChange={handleChange}
                        placeholder="Location (optional)"
                        options={(catalog.locations || []).map((loc) => {
                            const lat = Number(loc.coordinates?.latitude);
                            const lng = Number(loc.coordinates?.longitude);
                            const hasPin = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
                            return {
                                value: loc._id,
                                label: hasPin ? loc.name : `${loc.name} (no punch pin)`,
                            };
                        })}
                    />
                </div>
                <div className="emp-add__field">
                    <span className="emp-add__label">No Shift</span>
                    <ResponsiveSelect
                        name="shiftId"
                        value={form.shiftId}
                        onChange={handleChange}
                        placeholder="No Shift"
                        options={shiftOptions.map((s) => ({
                            value: s.key,
                            label: `${s.name}${s.startTime && s.endTime ? ` (${s.startTime}–${s.endTime})` : ''}`,
                        }))}
                    />
                </div>
                <div className="emp-add__field emp-add__field--full">
                    <span className="emp-add__label">
                        {managers.length > 0 ? 'Select manager (required) *' : 'Select manager'}
                    </span>
                    <ResponsiveSelect
                        name="manager"
                        value={form.manager}
                        onChange={handleChange}
                        required={managers.length > 0}
                        disabled={loadingManagers}
                        placeholder={loadingManagers ? 'Loading managers...' : managers.length > 0 ? 'Select manager (required)' : 'Select manager'}
                        options={[
                            ...(managers.length === 0 && !loadingManagers
                                ? [{ value: 'Admin', label: 'Admin profile — organization root (no manager)' }]
                                : []),
                            ...managers.map((mgr) => {
                                const fullName = `${mgr.name}${mgr.lastName ? ` ${mgr.lastName}` : ''}`.trim();
                                const isRoot = !mgr.managerId;
                                return {
                                    value: mgr._id || fullName,
                                    label: `${fullName} — ${mgr.position}${isRoot ? ' (Admin root)' : ''}`,
                                };
                            }),
                        ]}
                    />
                    {!loadingManagers && managers.length === 0 ? (
                        <p className="emp-add__hint">
                            No employees yet — this profile becomes the organization Admin root (managerId empty).
                            Department managers added later should report to this Admin.
                        </p>
                    ) : !loadingManagers ? (
                        <p className="emp-add__hint">
                            Every employee after the Admin root must select a manager. Department managers
                            can report directly to Admin; others follow their department hierarchy.
                        </p>
                    ) : null}
                </div>
                {canAssignHr && (
                    <div className="emp-add__field">
                        <span className="emp-add__label">Select HR</span>
                        <ResponsiveSelect
                            name="assignedHrId"
                            value={primaryHr?.id || ''}
                            onChange={handleChange}
                            disabled={!hrRepresentatives || hrRepresentatives.length < 2}
                            placeholder={hrOptionsError ? 'HR list unavailable' : !hrRepresentatives
                                ? 'Loading HR representatives…' : hrRepresentatives.length === 0
                                    ? 'No active HR representatives' : 'Select HR (optional)'}
                            options={(hrRepresentatives ?? []).map((hr) => ({ value: hr.id, label: hr.name }))}
                        />
                        {hrRepresentatives?.length === 1 && (
                            <p className="emp-add__hint">Automatically assigned as the only active HR representative.</p>
                        )}
                    </div>
                )}
                <div className="emp-add__field">
                    <span className="emp-add__label">Select job category *</span>
                    <ResponsiveSelect
                        name="jobCategory"
                        value={form.jobCategory}
                        onChange={handleChange}
                        required
                        placeholder="Select job category"
                        options={jobCategories.map((cat) => ({ value: cat, label: cat }))}
                    />
                </div>
                <div className="emp-add__field">
                    <label className="emp-add__label" htmlFor="add-emp-salary">Annual salary *</label>
                    <input
                        id="add-emp-salary"
                        className={inputClass}
                        name="salary"
                        placeholder="Annual salary"
                        type="number"
                        value={form.salary}
                        onChange={handleChange}
                        required
                    />
                </div>
            </div>

            <div className="emp-add__panel emp-add__panel--accent space-y-3">
                <div>
                    <h3>Access &amp; home screen</h3>
                    <p className="emp-add__hint">
                        This controls which dashboard and modules they get after login. Department and job title are labels only — they do not pick the home screen.
                    </p>
                </div>
                <div className="emp-add__field">
                    <span className="emp-add__label">Select access &amp; home *</span>
                    <ResponsiveSelect
                        name="systemRole"
                        value={form.systemRole || DEFAULT_SYSTEM_ROLE}
                        onChange={handleChange}
                        required
                        disabled={loadingRoles || Boolean(roleCatalogError)}
                        placeholder={loadingRoles ? 'Loading access options…' : 'Select access & home'}
                        options={roleCatalog.map((role) => ({
                            value: role.id,
                            label: `${role.label} → ${getSystemRoleHome(role.id).label}`,
                        }))}
                    />
                </div>
                {roleCatalogError && (
                    <div className="emp-add__hint" role="alert">
                        {roleCatalogError}{' '}
                        <button type="button" className="underline" onClick={loadRoleCatalog}>Retry</button>
                    </div>
                )}
                {form.systemRole && !roleCatalogError ? (
                    <p className="emp-add__hint">
                        Opens <span className="font-medium text-slate-800">{getSystemRoleHome(form.systemRole).label}</span>
                        {' '}({getSystemRoleHome(form.systemRole).path})
                        {roleCatalog.find((r) => r.id === form.systemRole)?.description
                            ? ` — ${roleCatalog.find((r) => r.id === form.systemRole).description}`
                            : ''}
                    </p>
                ) : null}
                {!systemRoleManual && roleSuggestionReason ? (
                    <p className="emp-add__hint">
                        Suggested from job details: {roleSuggestionReason}. You can change the selection above.
                    </p>
                ) : null}
                {systemRoleManual && roleMismatch.mismatch ? (
                    <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        Job details suggest {getRoleLabel(roleMismatch.suggestedRoleId, roleCatalog)}. You overrode access to {selectedRoleLabel}.
                    </p>
                ) : null}
            </div>

            <div className="emp-add__panel space-y-3">
                <label className="emp-add__check">
                    <input
                        type="checkbox"
                        checked={Boolean(form.onProbation)}
                        onChange={(e) =>
                            setForm((prev) => ({ ...prev, onProbation: e.target.checked }))
                        }
                    />
                    <span>
                        <span className="block text-sm font-semibold text-slate-900">
                            Put this employee on probation
                        </span>
                        <span className="block text-xs text-slate-500 mt-0.5">
                            Off by default. Only enable if this hire should start a probation period.
                        </span>
                    </span>
                </label>
                {form.onProbation ? (
                    <div className="emp-add__field" style={{ maxWidth: '16rem' }}>
                        <label className="emp-add__label" htmlFor="add-emp-probationMonths">
                            Probation duration (months)
                        </label>
                        <input
                            id="add-emp-probationMonths"
                            className={inputClass}
                            name="probationMonths"
                            type="number"
                            min={1}
                            max={36}
                            step={1}
                            value={form.probationMonths}
                            onChange={handleChange}
                        />
                    </div>
                ) : null}
            </div>
        </div>
    );

    const renderProfileStep = () => (
        <div className="space-y-5">
            <p className="emp-add__hint">Add the employee’s contact, identity and payroll details now. These fields are optional and can be updated later.</p>
            {[
                ['Personal & contact', [
                    ['birthDate', 'Date of birth', 'date'],
                    ['gender', 'Gender', ['Male', 'Female', 'Other', 'Prefer not to say']],
                    ['phone1', 'Primary phone', 'tel'], ['phone2', 'Alternate phone', 'tel'],
                    ['personalEmail', 'Personal email', 'email'], ['address', 'Residential address'], ['city', 'City'],
                    ['maritalStatus', 'Marital status', ['Single', 'Married', 'Divorced', 'Widowed']],
                    ['spouseName', 'Spouse name'], ['marriageDate', 'Marriage anniversary', 'date'],
                    ['nationalIdType', 'National ID type', ['Aadhaar', 'Voter ID (EPIC)', 'Passport', 'PAN', 'Driving License', 'Other']],
                    ['nationalId', 'National ID number'],
                ]],
                ['Emergency contact', [
                    ['emergencyContactName', 'Contact name'], ['emergencyContactPhone', 'Contact phone', 'tel'],
                    ['emergencyContactRelationship', 'Relationship'],
                ]],
                ['Bank & payroll', [
                    ['bankName', 'Bank name'], ['accountName', 'Account holder name'], ['accountNo', 'Account number'],
                    ['ifsc', 'IFSC code'], ['panNumber', 'PAN number'], ['epfUan', 'EPF UAN'],
                    ['taxRegime', 'Tax regime', ['old', 'new']],
                ]],
            ].map(([heading, fields]) => (
                <fieldset className="emp-add__panel" key={heading}>
                    <legend className="emp-add__label">{heading}</legend>
                    <div className="emp-add__grid">
                        {fields.map(([name, label, type = 'text']) => (
                            <div className="emp-add__field" key={name}>
                                <label className="emp-add__label" htmlFor={`add-emp-${name}`}>{label}</label>
                                {Array.isArray(type) ? (
                                    <select id={`add-emp-${name}`} name={name} className={inputClass} value={form[name]} onChange={handleChange}>
                                        <option value="">Select {label.toLowerCase()}</option>
                                        {type.map((value) => <option key={value} value={value}>{value}</option>)}
                                    </select>
                                ) : (
                                    <input id={`add-emp-${name}`} name={name} type={type} className={inputClass} value={form[name]} onChange={handleChange}
                                        max={name === 'birthDate' ? new Date().toLocaleDateString('en-CA') : undefined} />
                                )}
                            </div>
                        ))}
                    </div>
                </fieldset>
            ))}
        </div>
    );

    const renderReviewStep = () => {
        const selected = roleCatalog.find((r) => r.id === form.systemRole);

        return (
            <div className="space-y-4">
                <div className="emp-add__panel">
                    <h3 className="mb-3 text-sm font-semibold uppercase tracking-wide text-[var(--dir-outline)]">Summary</h3>
                    <dl className="emp-add__summary">
                        <div>
                            <dt>Name</dt>
                            <dd>{form.name} {form.lastName}</dd>
                        </div>
                        <div>
                            <dt>Email</dt>
                            <dd>{form.email}</dd>
                        </div>
                        <div>
                            <dt>Department</dt>
                            <dd>{selectedDepartmentName}</dd>
                        </div>
                        <div>
                            <dt>Job title</dt>
                            <dd>{selectedJobRoleName}</dd>
                        </div>
                        <div>
                            <dt>Position</dt>
                            <dd>{selectedDesignationName}</dd>
                        </div>
                        <div>
                            <dt>Manager</dt>
                            <dd>{managerLabel}</dd>
                        </div>
                        {canAssignHr && hrRepresentatives && (
                            <div>
                                <dt>Primary HR</dt>
                                <dd>{primaryHr?.name || 'Unassigned'}</dd>
                            </div>
                        )}
                        <div>
                            <dt>Shift</dt>
                            <dd>{selectedShiftLabel}</dd>
                        </div>
                        <div>
                            <dt>Probation</dt>
                            <dd>
                                {form.onProbation
                                    ? `Yes — ${form.probationMonths || 6} month(s)`
                                    : 'No'}
                            </dd>
                        </div>
                        <div>
                            <dt>Access &amp; home</dt>
                            <dd style={{ color: 'var(--dir-primary)' }}>
                                {selectedRoleLabel}
                                <span className="ml-1 text-xs font-normal text-slate-500">
                                    → {getSystemRoleHome(form.systemRole).label}
                                    {!systemRoleManual && roleSuggestionReason ? ' (suggested)' : ''}
                                </span>
                            </dd>
                        </div>
                        <div>
                            <dt>Date of joining</dt>
                            <dd>{form.joiningDate || 'Today (default)'}</dd>
                        </div>
                        <div>
                            <dt>Primary phone</dt>
                            <dd>{form.phone1 || '—'}</dd>
                        </div>
                        <div>
                            <dt>Emergency contact</dt>
                            <dd>{[form.emergencyContactName, form.emergencyContactPhone].filter(Boolean).join(' · ') || '—'}</dd>
                        </div>
                        <div>
                            <dt>Bank account</dt>
                            <dd>{form.accountNo ? `${form.bankName} · ending ${form.accountNo.slice(-4)}` : '—'}</dd>
                        </div>
                        <div>
                            <dt>Salary</dt>
                            <dd>₹{Number(form.salary).toLocaleString('en-IN')}</dd>
                        </div>
                    </dl>
                    {selected?.description ? (
                        <p className="emp-add__hint" style={{ marginTop: '1rem' }}>{selected.description}</p>
                    ) : null}
                </div>

                {roleMismatch.mismatch ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                        Job details suggest {getRoleLabel(roleMismatch.suggestedRoleId, roleCatalog)}. Access &amp; home is set to{' '}
                        {selectedRoleLabel} → {getSystemRoleHome(form.systemRole).label}.
                    </div>
                ) : null}
            </div>
        );
    };

    if (!canAddEmployee) {
        return <Navigate to={getDefaultDashboardRoute(user, employee)} replace />;
    }

    return (
        <div className={`emp-add overflow-x-hidden ${embedded ? 'emp-add--embedded' : 'min-h-screen'}`}>
            <div className="page-shell">
                <div className="page-shell-inner emp-add__shell">
                    <div className="emp-add__card">
                        {!embedded && <div className="emp-add__header">
                            <div>
                                <span className="emp-add__kicker">Talent Onboarding</span>
                                <h1>Add New Employee Record</h1>
                            </div>
                            <button
                                type="button"
                                className="emp-add__close"
                                aria-label="Close add employee"
                                onClick={() => embedded ? onClose?.() : navigate('/employees')}
                            >
                                ×
                            </button>
                        </div>

                        }
                        {renderStepIndicator()}

                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                if (step < VISIBLE_STEPS.length - 1) goNext();
                                else submitEmployee();
                            }}
                        >
                            <div className="emp-add__body">
                                {(error || employeeError) && (
                                    <p className="emp-add__error">
                                        {error ||
                                            (typeof employeeError === 'string'
                                                ? employeeError
                                                : employeeError?.message || 'Failed to create employee')}
                                    </p>
                                )}
                                {step === 0 && renderPersonalStep()}
                                {step === 1 && renderJobStep()}
                                {step === 2 && renderProfileStep()}
                                {step === 3 && renderReviewStep()}
                            </div>

                            <div className="emp-add__footer">
                                {step > 0 ? (
                                    <button
                                        type="button"
                                        onClick={goBack}
                                        disabled={employeeStatus === 'loading'}
                                        className="emp-add__btn emp-add__btn-secondary"
                                    >
                                        Back
                                    </button>
                                ) : (
                                    <span />
                                )}
                                <div className="emp-add__footer-right">
                                    <button
                                        type="button"
                                        className="emp-add__btn emp-add__btn-ghost"
                                        onClick={() => embedded ? onClose?.() : navigate('/employees')}
                                        disabled={employeeStatus === 'loading'}
                                    >
                                        Cancel
                                    </button>
                                    <button
                                        type="submit"
                                        disabled={employeeStatus === 'loading'}
                                        className="emp-add__btn emp-add__btn-primary"
                                    >
                                        {employeeStatus === 'loading'
                                            ? 'Creating…'
                                            : step < VISIBLE_STEPS.length - 1
                                              ? 'Continue'
                                              : 'Create & Provision Employee'}
                                    </button>
                                </div>
                            </div>
                        </form>
                    </div>
                </div>
            </div>

            <ElevatedRoleConfirmModal
                open={showElevatedModal}
                roleId={resolveSystemRole()}
                roleLabel={selectedRoleLabel}
                onConfirm={handleElevatedConfirm}
                onCancel={handleElevatedCancel}
            />
            <ReplaceProfileConfirmModal
                open={showReplaceModal}
                existingProfile={existingProfileToReplace}
                onConfirm={handleReplaceConfirm}
                onCancel={handleReplaceCancel}
            />
        </div>
    );
}

export default AddEmployee;
