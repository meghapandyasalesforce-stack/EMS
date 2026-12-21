import OfferPdfTemplatePreview from './OfferPdfTemplatePreview';
import FormDialogOverlay from '../ui/FormDialogOverlay.jsx';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { FaCheckCircle, FaExclamationTriangle, FaRedo, FaTimesCircle } from 'react-icons/fa';
import axios from '../../utils/axios';
import { ADMIN_LIFECYCLE_ENDPOINT } from '../../utils/constant';
import LoadingSpinner from '../LoadingSpinner';
import { CmButton } from '../corporateModern';

const REQUIRED_TOKENS = ['candidateName', 'position'];

function buildItemKey(item) {
    if (!item) return '';
    return `${item.page}|${item.x}|${item.y}|${item.text}`;
}

function fieldDecisionKey(field) {
    return field.occurrenceKey || field.itemKey || field.placeholderToken;
}

function fieldToMapping(field) {
    return {
        placeholderToken: field.placeholderToken,
        label: field.label,
        sourceText: field.sourceText,
        itemKey: field.itemKey,
        page: field.page,
        x: field.x,
        y: field.y,
        width: field.width,
        height: field.height,
        fontSize: field.fontSize,
        confidence: field.confidence,
        confidenceLevel: field.confidenceLevel === 'low' ? 'high' : field.confidenceLevel,
        replacementStrategy: 'overlay',
        required: REQUIRED_TOKENS.includes(field.placeholderToken),
    };
}

/**
 * Decision state keyed by occurrence (itemKey) so the same token can map
 * multiple annexure cells (e.g. Gross Salary appearing twice).
 */
function initialDecisions(verificationFields = []) {
    const decisions = {};
    for (const field of verificationFields) {
        if (!field.hasSuggestion && !field.detected) continue;
        const key = fieldDecisionKey(field);
        if (field.confidenceLevel === 'high') {
            decisions[key] = 'accepted';
        } else if (field.confidenceLevel === 'medium') {
            decisions[key] = 'pending';
        } else if (field.hasSuggestion) {
            decisions[key] = 'low';
        }
    }
    return decisions;
}

const OfferPdfFieldMapping = ({ template, onClose, onSaved }) => {
    const [loading, setLoading] = useState(true);
    const [detecting, setDetecting] = useState(false);
    const [saving, setSaving] = useState(false);
    const [fieldGroups, setFieldGroups] = useState([]);
    const [extractedItems, setExtractedItems] = useState([]);
    const [hasSelectableText, setHasSelectableText] = useState(true);
    const [isVerified, setIsVerified] = useState(false);
    const [verificationFields, setVerificationFields] = useState([]);
    const [decisions, setDecisions] = useState({});
    const [manualOverrides, setManualOverrides] = useState({});
    const [validationErrors, setValidationErrors] = useState([]);
    const [detectionSummary, setDetectionSummary] = useState(null);
    const [editingField, setEditingField] = useState(null);
    const [textSearch, setTextSearch] = useState('');
    const [customFields, setCustomFields] = useState([]);
    const [customName, setCustomName] = useState('');
    const [customType, setCustomType] = useState('text');

    const addCustomField = () => {
        const label = customName.trim();
        const suffix = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);
        const token = `custom_${suffix}`;
        if (!suffix || customFields.some(field => field.token === token)) {
            toast.error('Enter a unique custom field name');
            return;
        }
        setCustomFields(previous => [...previous, { token, label, type: customType }]);
        setCustomName('');
        setTextSearch('');
        setEditingField(token);
    };

    const load = useCallback(async () => {
        try {
            setLoading(true);
            const [fieldsRes, extractRes] = await Promise.all([
                axios.get(`${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/pdf/fields`, { withCredentials: true }),
                axios.get(`${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/${template._id}/pdf/extract`, { withCredentials: true }),
            ]);
            if (fieldsRes.data?.success) setFieldGroups(fieldsRes.data.data || []);
            if (extractRes.data?.success) {
                const data = extractRes.data.data;
                setExtractedItems(data.extractedTextItems || []);
                setCustomFields(data.customFields || []);
                setHasSelectableText(data.hasSelectableText !== false);
                setIsVerified(data.isVerified === true);
                const fields = data.verificationFields || [];
                setVerificationFields(fields);
                setDetectionSummary(data.detectionSummary || null);

                if (data.fieldMappings?.length && data.isVerified) {
                    const fromSaved = {};
                    const overrides = {};
                    for (const m of data.fieldMappings) {
                        const key = m.itemKey || `${m.placeholderToken}|${m.page}|${m.x}|${m.y}|${m.sourceText}`;
                        fromSaved[key] = 'accepted';
                        overrides[key] = m;
                    }
                    for (const field of fields) {
                        const key = fieldDecisionKey(field);
                        if (field.hasSuggestion && !fromSaved[key]) {
                            fromSaved[key] = 'ignored';
                        }
                    }
                    setDecisions(fromSaved);
                    setManualOverrides(overrides);
                } else {
                    setDecisions(initialDecisions(fields));
                    setManualOverrides({});
                }
            }
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to load PDF template');
        } finally {
            setLoading(false);
        }
    }, [template._id]);

    useEffect(() => { load(); }, [load]);

    const textOptions = useMemo(
        () => extractedItems.map((item) => ({
            value: buildItemKey(item),
            item,
        })),
        [extractedItems],
    );

    const searchTerm = textSearch.trim().toLowerCase();
    const matchingText = textOptions.filter(({ item }) => item.text.toLowerCase().includes(searchTerm));

    const allFieldOptions = useMemo(() => {
        const fromGroups = [...fieldGroups.flatMap((g) => g.fields), ...customFields];
        const seen = new Set();
        return fromGroups.filter((f) => {
            if (seen.has(f.token)) return false;
            seen.add(f.token);
            return true;
        });
    }, [fieldGroups, customFields]);

    const fieldByOccurrence = useMemo(() => {
        const map = new Map();
        for (const f of verificationFields) map.set(fieldDecisionKey(f), f);
        return map;
    }, [verificationFields]);

    /** Fields that actually exist / were suggested from the PDF (no invented empty rows). */
    const suggestedFields = useMemo(
        () => verificationFields.filter((f) => f.hasSuggestion || f.detected),
        [verificationFields],
    );

    const highFields = useMemo(
        () => suggestedFields.filter((f) => f.confidenceLevel === 'high' && decisions[fieldDecisionKey(f)] !== 'ignored'),
        [suggestedFields, decisions],
    );

    const mediumFields = useMemo(
        () => suggestedFields.filter((f) => f.confidenceLevel === 'medium' && decisions[fieldDecisionKey(f)] !== 'ignored'),
        [suggestedFields, decisions],
    );

    const lowFields = useMemo(
        () => suggestedFields.filter((f) => (
            f.confidenceLevel === 'low'
            && decisions[fieldDecisionKey(f)] !== 'ignored'
            && decisions[fieldDecisionKey(f)] !== 'accepted'
        )),
        [suggestedFields, decisions],
    );

    const pendingMediumCount = useMemo(
        () => mediumFields.filter((f) => decisions[fieldDecisionKey(f)] === 'pending').length,
        [mediumFields, decisions],
    );

    const buildMappingsFromDecisions = useCallback((decisionMap) => {
        const mappings = [];
        const seen = new Set();

        for (const [occKey, decision] of Object.entries(decisionMap)) {
            if (decision !== 'accepted') continue;
            if (seen.has(occKey)) continue;
            seen.add(occKey);

            if (manualOverrides[occKey]) {
                const m = manualOverrides[occKey];
                mappings.push({
                    ...m,
                    required: REQUIRED_TOKENS.includes(m.placeholderToken),
                });
                continue;
            }

            const field = fieldByOccurrence.get(occKey);
            if (field?.itemKey && field?.sourceText) {
                mappings.push(fieldToMapping(field));
            }
        }

        return mappings;
    }, [manualOverrides, fieldByOccurrence]);

    const acceptAllDetectedDecisions = useCallback(() => {
        const next = { ...decisions };
        for (const field of suggestedFields) {
            if (field.confidenceLevel === 'high' || field.confidenceLevel === 'medium') {
                const key = fieldDecisionKey(field);
                if (next[key] !== 'ignored') {
                    next[key] = 'accepted';
                }
            }
        }
        return next;
    }, [decisions, suggestedFields]);

    const buildMappingsPayload = useCallback(
        () => buildMappingsFromDecisions(decisions),
        [buildMappingsFromDecisions, decisions],
    );

    const setDecision = (occKey, decision) => {
        setValidationErrors([]);
        setDecisions((prev) => ({ ...prev, [occKey]: decision }));
    };

    const confirmField = (field) => setDecision(fieldDecisionKey(field), 'accepted');
    const ignoreField = (field) => {
        const key = fieldDecisionKey(field);
        setDecision(key, 'ignored');
        setManualOverrides((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
        });
    };

    const setManualMapping = (token, label, itemKey) => {
        setValidationErrors([]);
        const occKey = itemKey || `manual|${token}`;
        if (!itemKey) {
            setDecision(occKey, 'ignored');
            return;
        }
        const option = textOptions.find((o) => o.value === itemKey);
        const item = option?.item;
        if (!item) return;
        setManualOverrides((prev) => ({
            ...prev,
            [occKey]: {
                placeholderToken: token,
                label,
                sourceText: item.text,
                itemKey,
                page: item.page,
                x: item.x,
                y: item.y,
                width: item.width,
                height: item.height,
                fontSize: item.fontSize,
                confidence: 100,
                confidenceLevel: 'high',
                replacementStrategy: 'overlay',
                required: REQUIRED_TOKENS.includes(token),
            },
        }));
        setDecision(occKey, 'accepted');
    };

    const rerunDetection = async () => {
        try {
            setDetecting(true);
            const { data } = await axios.post(
                `${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/${template._id}/pdf/detect`,
                {},
                { withCredentials: true },
            );
            if (!data.success) throw new Error(data.message);
            toast.success('Field detection completed');
            await load();
        } catch (error) {
            toast.error(error.response?.data?.message || 'Detection failed');
        } finally {
            setDetecting(false);
        }
    };

    const clientValidation = useMemo(() => {
        const mappings = buildMappingsPayload();
        const errors = [];
        const mapped = new Set(mappings.map((m) => m.placeholderToken));
        for (const token of REQUIRED_TOKENS) {
            if (!mapped.has(token)) {
                const label = allFieldOptions.find((f) => f.token === token)?.label || token;
                errors.push(`${label} must be mapped`);
            }
        }
        for (const mapping of mappings) {
            if (!mapping.itemKey || !mapping.sourceText) {
                errors.push(`${mapping.label || mapping.placeholderToken} has no PDF region selected`);
            }
        }
        if (pendingMediumCount > 0) {
            errors.push(`${pendingMediumCount} field(s) still need confirmation`);
        }
        return errors;
    }, [buildMappingsPayload, allFieldOptions, pendingMediumCount]);

    const saveMappings = async (decisionMap) => {
        const mappings = buildMappingsFromDecisions(decisionMap);
        const mapped = new Set(mappings.map((m) => m.placeholderToken));
        const errors = [];
        for (const token of REQUIRED_TOKENS) {
            if (!mapped.has(token)) {
                const label = allFieldOptions.find((f) => f.token === token)?.label || token;
                errors.push(`${label} must be mapped`);
            }
        }
        for (const mapping of mappings) {
            if (!mapping.itemKey || !mapping.sourceText) {
                errors.push(`${mapping.label || mapping.placeholderToken} has no PDF region selected`);
            }
        }
        if (errors.length) {
            setValidationErrors(errors);
            toast.error('Fix field confirmation before saving');
            return false;
        }

        try {
            setSaving(true);
            const { data } = await axios.put(
                `${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/${template._id}/pdf/mappings`,
                { mappings, customFields },
                { withCredentials: true },
            );
            if (!data.success) throw new Error(data.message);
            toast.success('Template confirmed — fields will be replaced automatically for each candidate');
            onSaved?.(data.data);
            onClose?.();
            return true;
        } catch (error) {
            const serverErrors = error.response?.data?.errors;
            if (Array.isArray(serverErrors)) {
                setValidationErrors(serverErrors.map((e) => e.message || String(e)));
            }
            toast.error(error.response?.data?.message || 'Confirm failed');
            return false;
        } finally {
            setSaving(false);
        }
    };

    const confirmAllDetected = async () => {
        const next = acceptAllDetectedDecisions();
        setDecisions(next);
        setValidationErrors([]);
        await saveMappings(next);
    };

    const confirmTemplate = async () => {
        if (clientValidation.length) {
            setValidationErrors(clientValidation);
            toast.error('Fix field confirmation before saving');
            return;
        }
        await saveMappings(decisions);
    };

    if (loading) return <LoadingSpinner message="Analyzing PDF template..." />;

    const missingRequired = REQUIRED_TOKENS.filter((token) => {
        const mappings = buildMappingsPayload();
        return !mappings.some((m) => m.placeholderToken === token);
    });

    return (
        <FormDialogOverlay recruitment className="bg-black/50">
            <div className="max-h-[92vh] w-full max-w-5xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
                <div className="mb-4 flex items-start justify-between gap-3">
                    <div>
                        <h3 className="text-lg font-semibold">
                            {isVerified ? 'PDF Template Fields' : 'PDF Template Fields'}
                            {' — '}
                            {template.name}
                        </h3>
                        <p className="mt-1 text-sm text-gray-600">
                            {isVerified
                                ? 'This template is verified. Future candidates use these mappings automatically.'
                                : 'Fields were detected and mapped automatically. Confirm once — values will be replaced for every new candidate.'}
                        </p>
                        {detectionSummary && (
                            <p className="mt-2 text-xs text-gray-500">
                                Detected: {detectionSummary.high || 0} high confidence
                                {detectionSummary.medium ? `, ${detectionSummary.medium} need confirmation` : ''}
                            </p>
                        )}
                    </div>
                    <button type="button" onClick={onClose} className="text-sm text-gray-500 hover:text-gray-800">Close</button>
                </div>

                {!hasSelectableText ? (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                        This PDF does not contain selectable text. Automatic field detection is unavailable for this PDF.
                    </div>
                ) : (
                    <div className="grid gap-6 lg:grid-cols-2">
                        <div className="space-y-4">
                            <div className="rounded-lg border border-blue-200 bg-blue-50 p-4">
                                <p className="mb-3 text-sm font-semibold text-blue-900">PDF Template Fields</p>
                                {suggestedFields.length === 0 ? (
                                    <p className="text-sm text-gray-500">No dynamic fields were detected in this PDF.</p>
                                ) : (
                                    <ul className="space-y-2">
                                        {highFields.map((field) => (
                                            <li
                                                key={fieldDecisionKey(field)}
                                                className="flex items-start gap-2 rounded border border-green-100 bg-white px-3 py-2 text-sm"
                                            >
                                                <FaCheckCircle className="mt-0.5 shrink-0 text-green-600" />
                                                <div className="min-w-0 flex-1">
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        <span className="font-medium text-gray-800">{field.label}</span>
                                                        <span className="text-xs text-gray-400">
                                                            Confidence: {field.confidence}%
                                                        </span>
                                                    </div>
                                                    <p className="mt-0.5 text-xs text-green-700">Detected automatically</p>
                                                    {field.sourceText && (
                                                        <p className="mt-0.5 italic text-gray-600">
                                                            Detected: &quot;{field.sourceText}&quot;
                                                        </p>
                                                    )}
                                                </div>
                                            </li>
                                        ))}

                                        {mediumFields.map((field) => {
                                            const decision = decisions[fieldDecisionKey(field)];
                                            const confirmed = decision === 'accepted';
                                            return (
                                                <li
                                                    key={fieldDecisionKey(field)}
                                                    className="flex items-start gap-2 rounded border border-amber-100 bg-white px-3 py-2 text-sm"
                                                >
                                                    {confirmed ? (
                                                        <FaCheckCircle className="mt-0.5 shrink-0 text-green-600" />
                                                    ) : (
                                                        <FaExclamationTriangle className="mt-0.5 shrink-0 text-amber-600" />
                                                    )}
                                                    <div className="min-w-0 flex-1">
                                                        <div className="flex flex-wrap items-center gap-2">
                                                            <span className="font-medium text-gray-800">{field.label}</span>
                                                            <span className="text-xs text-gray-400">
                                                                Confidence: {field.confidence}%
                                                            </span>
                                                        </div>
                                                        <p className="mt-0.5 text-xs text-amber-700">
                                                            {confirmed ? 'Confirmed' : 'Needs confirmation'}
                                                        </p>
                                                        {field.sourceText && (
                                                            <p className="mt-0.5 italic text-gray-600">
                                                                Detected: &quot;{field.sourceText}&quot;
                                                            </p>
                                                        )}
                                                        {!confirmed && (
                                                            <div className="mt-2 flex flex-wrap gap-2">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => confirmField(field)}
                                                                    className="rounded border border-green-300 bg-green-50 px-2.5 py-1 text-xs font-medium text-green-800 hover:bg-green-100"
                                                                >
                                                                    Confirm
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => ignoreField(field)}
                                                                    className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                                                >
                                                                    Ignore
                                                                </button>
                                                            </div>
                                                        )}
                                                    </div>
                                                </li>
                                            );
                                        })}

                                        {lowFields.map((field) => (
                                            <li
                                                key={fieldDecisionKey(field)}
                                                className="flex items-start gap-2 rounded border border-gray-200 bg-white px-3 py-2 text-sm"
                                            >
                                                <FaTimesCircle className="mt-0.5 shrink-0 text-gray-400" />
                                                <div className="min-w-0 flex-1">
                                                    <span className="font-medium text-gray-800">{field.label}</span>
                                                    <p className="mt-0.5 text-xs text-gray-500">
                                                        Could not confidently identify this field.
                                                    </p>
                                                    {field.sourceText && (
                                                        <p className="mt-0.5 italic text-gray-400">
                                                            &quot;{field.sourceText}&quot;
                                                        </p>
                                                    )}
                                                    <div className="mt-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => ignoreField(field)}
                                                            className="rounded border border-gray-300 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
                                                        >
                                                            Ignore
                                                        </button>
                                                    </div>
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>

                            {missingRequired.length > 0 && (
                                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                                    <p className="font-medium">Required fields not yet mapped:</p>
                                    <ul className="mt-1 list-disc pl-5">
                                        {missingRequired.map((token) => (
                                            <li key={token}>
                                                {allFieldOptions.find((f) => f.token === token)?.label || token}
                                            </li>
                                        ))}
                                    </ul>
                                    <p className="mt-2 text-xs">
                                        Use Manual mapping below only if automatic detection missed a required field.
                                    </p>
                                </div>
                            )}

                            <details
                                    className="rounded-lg border p-4"
                                >
                                    <summary className="cursor-pointer text-sm font-semibold text-gray-800">
                                        Financial fields and custom mapping
                                    </summary>
                                    <p className="mt-2 text-xs text-gray-500">
                                        Select the PDF text to replace. HR enters values when preparing each offer.
                                    </p>
                                    <div className="mt-3 grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                                        <input aria-label="Custom field name" placeholder="Custom field name" maxLength={80} value={customName} onChange={event => setCustomName(event.target.value)} className="min-w-0 rounded-lg border px-3 py-2 text-sm" />
                                        <select aria-label="Custom field type" value={customType} onChange={event => setCustomType(event.target.value)} className="rounded-lg border px-3 py-2 text-sm">
                                            <option value="text">Text</option>
                                            <option value="number">Number</option>
                                            <option value="date">Date</option>
                                            <option value="currency">Currency</option>
                                        </select>
                                        <CmButton variant="outline" size="sm" type="button" onClick={addCustomField}>Add field</CmButton>
                                    </div>
                                    <div className="mt-3 space-y-3">
                                        {allFieldOptions.filter(({ token, kind }) => kind === 'financial' || token.startsWith('custom_')
                                            || ['noticePeriod', 'probationPeriod'].includes(token) || missingRequired.includes(token)).map((field) => {
                                            const suggested = verificationFields.find((f) => f.placeholderToken === field.token);
                                            const overrideKey = Object.keys(manualOverrides).find(
                                                (k) => manualOverrides[k]?.placeholderToken === field.token,
                                            );
                                            const override = overrideKey ? manualOverrides[overrideKey] : null;
                                            const currentKey = override?.itemKey
                                                || (suggested && decisions[fieldDecisionKey(suggested)] === 'accepted' && suggested?.itemKey)
                                                || '';
                                            const selectedItem = textOptions.find(({ value }) => value === currentKey)?.item;
                                            const isEditing = editingField === field.token;
                                            const chooseText = (value) => {
                                                if (currentKey && value !== currentKey) {
                                                    ignoreField({ itemKey: overrideKey || fieldDecisionKey(suggested) });
                                                }
                                                if (value) setManualMapping(field.token, field.label, value);
                                                setEditingField(null);
                                            };

                                            return (
                                                <div key={field.token} className="min-w-0 rounded-lg border border-slate-200 bg-white p-3 text-sm">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <div className="min-w-0">
                                                            <p className="font-medium text-slate-800">{field.label}</p>
                                                            <p className="mt-1 truncate text-xs text-slate-600" title={selectedItem?.text}>
                                                                {selectedItem ? `${selectedItem.text} · Page ${selectedItem.page + 1}` : 'Not mapped'}
                                                            </p>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            aria-expanded={isEditing}
                                                            aria-label={`${selectedItem ? 'Change' : 'Choose text for'} ${field.label}`}
                                                            onClick={() => {
                                                                setTextSearch('');
                                                                setEditingField(isEditing ? null : field.token);
                                                            }}
                                                            className="shrink-0 rounded-lg bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                                                        >
                                                            {isEditing ? 'Close' : selectedItem ? 'Change' : 'Choose text'}
                                                        </button>
                                                    </div>
                                                    {isEditing && (
                                                        <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
                                                            <input
                                                                type="search"
                                                                aria-label={`Search PDF text for ${field.label}`}
                                                                placeholder="Search text in the PDF…"
                                                                value={textSearch}
                                                                onChange={(event) => setTextSearch(event.target.value)}
                                                                className="w-full rounded-lg border border-slate-300 px-3 py-2"
                                                            />
                                                            <div className="max-h-52 space-y-1 overflow-y-auto overscroll-contain">
                                                                {matchingText.map(({ value, item }) => (
                                                                    <button
                                                                        key={value}
                                                                        type="button"
                                                                        aria-pressed={value === currentKey}
                                                                        onClick={() => chooseText(value)}
                                                                        className="flex w-full items-start justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs text-slate-800 hover:bg-slate-100 aria-pressed:bg-emerald-100"
                                                                    >
                                                                        <span className="min-w-0 [overflow-wrap:anywhere]">{item.text}</span>
                                                                        <span className="shrink-0 text-slate-500">Page {item.page + 1}</span>
                                                                    </button>
                                                                ))}
                                                                {!matchingText.length && <p className="px-3 py-2 text-xs text-slate-600">No matching PDF text.</p>}
                                                            </div>
                                                            {field.token.startsWith('custom_') && (
                                                            <button type="button" onClick={() => {
                                                                chooseText('');
                                                                setCustomFields(previous => previous.filter(item => item.token !== field.token));
                                                            }} className="mr-3 text-xs font-semibold text-red-700 underline">
                                                                Remove field
                                                            </button>
                                                        )}
                                                        {currentKey && (
                                                                <button type="button" onClick={() => chooseText('')} className="text-xs font-semibold text-slate-700 underline">
                                                                    Clear mapping
                                                                </button>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </details>

                            {validationErrors.length > 0 && (
                                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                                    <p className="font-medium">Cannot save until these are fixed:</p>
                                    <ul className="mt-1 list-disc pl-5">
                                        {validationErrors.map((err) => <li key={err}>{err}</li>)}
                                    </ul>
                                </div>
                            )}
                        </div>
                        <div>
                            <p className="mb-2 text-sm font-medium text-gray-700">Template PDF</p>
                            <OfferPdfTemplatePreview templateId={template._id} />
                        </div>
                    </div>
                )}

                <div className="mt-6 flex flex-wrap justify-end gap-2 border-t pt-4">
                    <button type="button" onClick={onClose} className="rounded-lg border px-4 py-2 text-sm">Cancel</button>
                    {hasSelectableText && (
                        <>
                            <CmButton variant="outline" onClick={rerunDetection} disabled={detecting}>
                                <FaRedo className="text-xs" /> {detecting ? 'Detecting...' : 'Re-run Detection'}
                            </CmButton>
                            {!isVerified && (
                                <CmButton onClick={confirmAllDetected} disabled={saving}>
                                    {saving ? 'Saving...' : 'Confirm All Detected Fields'}
                                </CmButton>
                            )}
                            <CmButton
                                variant={isVerified ? undefined : 'outline'}
                                onClick={confirmTemplate}
                                disabled={saving || clientValidation.length > 0}
                            >
                                {saving ? 'Saving...' : (isVerified ? 'Update Mappings' : 'Save Template')}
                            </CmButton>
                        </>
                    )}
                </div>
            </div>
        </FormDialogOverlay>
    );
};

export default OfferPdfFieldMapping;
