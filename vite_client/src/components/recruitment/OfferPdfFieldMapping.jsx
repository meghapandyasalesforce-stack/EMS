import OfferPdfTemplatePreview from './OfferPdfTemplatePreview';
import FormDialogOverlay from '../ui/FormDialogOverlay.jsx';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import { FaCheckCircle, FaExclamationTriangle, FaRedo, FaTimesCircle } from 'react-icons/fa';
import axios from '../../utils/axios';
import { ADMIN_LIFECYCLE_ENDPOINT } from '../../utils/constant';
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
        occurrenceKey: field.occurrenceKey,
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
    const [loadError, setLoadError] = useState('');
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
    const [customFields, setCustomFields] = useState([]);
    const [customName, setCustomName] = useState('');
    const [customType, setCustomType] = useState('text');

    const customSuffix = customName.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 60);
    const customToken = `custom_${customSuffix}`;

    const addCustomField = () => {
        const label = customName.trim();
        const token = customToken;
        if (!customSuffix || customFields.some(field => field.token === token)) {
            toast.error('Enter a unique custom field name');
            return;
        }
        setCustomFields(previous => [...previous, { token, label, type: customType }]);
        setCustomName('');
        for (const field of verificationFields) {
            if (field.placeholderToken === token && field.hasSuggestion) {
                setDecisions(previous => ({ ...previous, [fieldDecisionKey(field)]: 'accepted' }));
            }
        }
    };

    const load = useCallback(async () => {
        try {
            setLoading(true);
            setLoadError('');
            const [fieldsRes, extractRes] = await Promise.all([
                axios.get(`${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/pdf/fields`, { withCredentials: true }),
                axios.get(`${ADMIN_LIFECYCLE_ENDPOINT}/offers/templates/${template._id}/pdf/extract`, { withCredentials: true }),
            ]);
            if (!fieldsRes.data?.success || !extractRes.data?.success || !extractRes.data.data) {
                throw new Error(extractRes.data?.message || fieldsRes.data?.message || 'Failed to load PDF template');
            }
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

                if (data.fieldMappings?.length) {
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
                            const hasSavedPosition = data.fieldMappings.some(mapping =>
                                mapping.page === field.page && Math.abs(mapping.x - field.x) < 2 && Math.abs(mapping.y - field.y) < 2);
                            const recognizedAmount = field.placeholderToken === 'annualCTC'
                                && field.detectedLabel === 'Annual CTC' && /^\[amount\]$/i.test(field.sourceText);
                            fromSaved[key] = (/^\{\{[^{}]+\}\}$/.test(field.sourceText || '') || recognizedAmount)
                                && !hasSavedPosition ? 'accepted' : 'ignored';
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
            setLoadError(error.response?.data?.message || error.message || 'Failed to load PDF template');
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
        () => verificationFields.filter((f) => (f.hasSuggestion || f.detected)
            && (!f.placeholderToken.startsWith('custom_') || customFields.some(field => field.token === f.placeholderToken))),
        [verificationFields, customFields],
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
                const custom = customFields.find(definition => definition.token === field.placeholderToken);
                if (field.placeholderToken.startsWith('custom_') && !custom) continue;
                mappings.push(fieldToMapping(custom ? { ...field, label: custom.label } : field));
            }
        }

        return mappings;
    }, [manualOverrides, fieldByOccurrence, customFields]);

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
        for (const field of customFields) {
            if (!mapped.has(field.token)) errors.push(`${field.label} needs {{${field.token}}} in the PDF`);
        }
        const unconfigured = new Set(verificationFields
            .filter(field => field.placeholderToken.startsWith('custom_') && !mapped.has(field.placeholderToken))
            .map(field => field.placeholderToken));
        for (const token of unconfigured) {
            if (!customFields.some(field => field.token === token)) errors.push(`Configure a name and type for {{${token}}}`);
        }
        return errors;
    }, [buildMappingsPayload, allFieldOptions, customFields, verificationFields]);

    const saveMappings = async (mappings) => {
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

    const confirmTemplate = async () => {
        if (clientValidation.length) {
            setValidationErrors(clientValidation);
            toast.error('Fix field confirmation before saving');
            return;
        }
        await saveMappings(buildMappingsPayload());
    };

    const currentMappings = buildMappingsPayload();
    const unconfiguredCustomTokens = [...new Set(verificationFields
        .filter(field => field.placeholderToken.startsWith('custom_') && !customFields.some(custom => custom.token === field.placeholderToken))
        .map(field => field.placeholderToken))];
    const mappingCounts = new Map();
    for (const { placeholderToken } of currentMappings) {
        mappingCounts.set(placeholderToken, (mappingCounts.get(placeholderToken) || 0) + 1);
    }
    const offerFields = allFieldOptions.filter(field => field.kind === 'financial' || field.token.startsWith('custom_'));
    const configuredOfferFields = offerFields.filter(field => mappingCounts.has(field.token) || field.token.startsWith('custom_'));
    const unusedOfferFields = offerFields.filter(field => field.kind === 'financial' && !mappingCounts.has(field.token));
    const removeCustomField = (token) => {
        currentMappings.filter(mapping => mapping.placeholderToken === token).forEach(ignoreField);
        setCustomFields(previous => previous.filter(field => field.token !== token));
    };

    const applySelectedText = (value) => {
        const { token, label, mapping } = editingField;
        if (value && value === mapping?.itemKey) {
            if (editingField.pending) confirmField(mapping);
        } else {
            if (mapping) ignoreField(mapping);
            if (value) setManualMapping(token, label, value);
        }
        setEditingField(null);
    };

    const openDetectedMapping = (field) => setEditingField({
        token: field.placeholderToken,
        label: field.label,
        mapping: manualOverrides[fieldDecisionKey(field)] || field,
        pending: decisions[fieldDecisionKey(field)] !== 'accepted',
    });

    if (loading || loadError) {
        return (
            <FormDialogOverlay recruitment className="bg-black/50" label="Edit PDF template" onDismiss={onClose}>
                <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
                    <h3 className="font-semibold">Edit PDF template</h3>
                    <p role={loadError ? 'alert' : 'status'} className="mt-2 text-sm text-slate-700">
                        {loadError || 'Analyzing PDF template…'}
                    </p>
                    <div className="mt-4 flex justify-end gap-2">
                        {loadError && <CmButton type="button" onClick={load}>Retry</CmButton>}
                        <CmButton type="button" variant="outline" onClick={onClose}>Close</CmButton>
                    </div>
                </div>
            </FormDialogOverlay>
        );
    }

    const missingRequired = REQUIRED_TOKENS.filter(token => (
        !currentMappings.some(mapping => mapping.placeholderToken === token)
    ));

    return (
        <FormDialogOverlay recruitment className="bg-black/50" label="Edit PDF template" onDismiss={onClose}>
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
                                : 'Reliable fields are mapped automatically. Review uncertain matches before saving. Only confirmed mappings are used in offers.'}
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
                                                {!/^\{\{[^{}]+\}\}$/.test(field.sourceText || '') && (
                                                    <CmButton size="sm" variant="outline" type="button" onClick={() => ignoreField(field)}>
                                                        Ignore
                                                    </CmButton>
                                                )}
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
                                                    <CmButton size="sm" variant="outline" type="button" onClick={() => openDetectedMapping(field)}>
                                                        Map Field
                                                    </CmButton>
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
                                                <CmButton size="sm" variant="outline" type="button" onClick={() => openDetectedMapping(field)}>
                                                    Map Field
                                                </CmButton>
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
                                        Add the matching placeholder to your source document and upload the PDF again, or use the advanced fallback for required fields.
                                    </p>
                                </div>
                            )}

                            <details className="rounded-lg border p-4">
                                <summary className="cursor-pointer text-sm font-semibold text-gray-800">
                                    Offer inputs and custom fields
                                    {unconfiguredCustomTokens.length > 0 && (
                                        <span className="ml-2 font-normal text-amber-800">· {unconfiguredCustomTokens.length} to configure</span>
                                    )}
                                </summary>
                                <p className="mt-2 text-sm text-gray-600">
                                    In Word or Google Docs, put a placeholder such as <code>{'{{annualCTC}}'}</code> where the value belongs, then export and upload the PDF. EMS maps those positions automatically. Enter values when preparing each offer.
                                </p>
                                <p className="mt-2 text-sm text-gray-600">
                                    For a custom field, choose a name and type that match the placeholder you put in the source document.
                                </p>
                                {unconfiguredCustomTokens.map(token => (
                                    <p key={token} className="mt-1 text-xs text-amber-800">Needs a name and type: <code>{`{{${token}}}`}</code></p>
                                ))}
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
                                {customSuffix && (
                                    <p className="mt-2 text-xs text-gray-600">Custom placeholder: <code>{`{{${customToken}}}`}</code></p>
                                )}
                                {configuredOfferFields.length === 0 && (
                                    <p className="mt-3 text-sm text-slate-600">No salary or custom fields are configured for this template.</p>
                                )}
                                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                                    {configuredOfferFields.map(field => {
                                        const count = mappingCounts.get(field.token);
                                        return (
                                            <div key={field.token} className="rounded-lg border border-slate-200 bg-white p-2.5 text-sm">
                                                <p className="font-medium text-slate-800">{field.label}</p>
                                                <code className="break-all text-xs text-slate-600">{`{{${field.token}}}`}</code>
                                                <p className="text-xs text-slate-600">{count ? `Mapped in ${count} place${count === 1 ? '' : 's'}` : 'Matching custom placeholder required'}</p>
                                                {field.token.startsWith('custom_') && (
                                                    <button type="button" className="mt-1 text-xs text-red-700" onClick={() => removeCustomField(field.token)}>Remove custom field</button>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                                {unusedOfferFields.length > 0 && (
                                    <details className="mt-3 rounded-lg border border-slate-200 px-3 py-2">
                                        <summary className="cursor-pointer text-sm font-medium text-slate-700">
                                            Optional placeholders not used in this template ({unusedOfferFields.length})
                                        </summary>
                                        <ul className="mt-2 grid gap-x-4 divide-y divide-slate-100 sm:grid-cols-2 sm:divide-y-0">
                                            {unusedOfferFields.map(field => (
                                                <li key={field.token} className="flex flex-wrap items-baseline gap-x-2 py-1.5 text-sm">
                                                    <span className="text-slate-700">{field.label}</span>
                                                    <code className="break-all text-xs text-slate-600">{`{{${field.token}}}`}</code>
                                                </li>
                                            ))}
                                        </ul>
                                    </details>
                                )}
                            </details>

                            {missingRequired.length > 0 && (
                                <details className="rounded-lg border p-4">
                                    <summary className="cursor-pointer text-sm font-semibold text-gray-800">Advanced fallback for required fields</summary>
                                    <div className="mt-2 flex flex-wrap gap-2">
                                        {missingRequired.map(token => {
                                            const label = allFieldOptions.find(field => field.token === token)?.label || token;
                                            return <CmButton key={token} type="button" variant="outline" size="sm" onClick={() => setEditingField({ token, label })}>Map {label}</CmButton>;
                                        })}
                                    </div>
                                </details>
                            )}

                            {(validationErrors.length > 0 || clientValidation.length > 0) && (
                                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
                                    <p className="font-medium">Cannot save until these are fixed:</p>
                                    <ul className="mt-1 list-disc pl-5">
                                        {(validationErrors.length ? validationErrors : clientValidation).map((err) => <li key={err}>{err}</li>)}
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
            {editingField && (
                <MappingPicker
                    field={editingField}
                    options={textOptions}
                    mappings={currentMappings}
                    onSelect={applySelectedText}
                    onClose={() => setEditingField(null)}
                />
            )}
        </FormDialogOverlay>
    );
};

function MappingPicker({ field, options, mappings, onSelect, onClose }) {
    const dialogRef = useRef(null);
    const searchRef = useRef(null);
    const [search, setSearch] = useState('');
    const query = search.trim().toLowerCase();
    const matches = options.filter(({ item }) => item.text.toLowerCase().includes(query));
    const mappedLabels = new Map(mappings
        .filter(mapping => mapping.itemKey !== field.mapping?.itemKey)
        .map(mapping => [mapping.itemKey, mapping.label || mapping.placeholderToken]));
    const locations = new Map();
    for (const { item } of matches) {
        const key = `${item.page}|${item.text}`;
        locations.set(key, (locations.get(key) || 0) + 1);
    }

    useEffect(() => {
        const dialog = dialogRef.current;
        dialog.showModal();
        searchRef.current.focus();
        return () => dialog.close();
    }, []);

    return (
        <dialog
            ref={dialogRef}
            aria-labelledby="pdf-map-field-title"
            onCancel={(event) => { event.preventDefault(); onClose(); }}
            className="m-auto w-[calc(100%_-_2rem)] max-w-lg rounded-2xl border border-slate-200 bg-white p-0 shadow-xl backdrop:bg-slate-900/45"
        >
            <div className="grid max-h-[min(75dvh,34rem)] grid-rows-[auto_minmax(0,1fr)_auto]">
                <div className="space-y-3 border-b border-slate-200 p-4">
                    <h2 id="pdf-map-field-title" className="text-base font-semibold text-slate-900">Map Field · {field.label}</h2>
                    <input
                        ref={searchRef}
                        type="search"
                        aria-label="Search PDF text"
                        placeholder="Search PDF text…"
                        value={search}
                        onChange={event => setSearch(event.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                </div>
                <div className="space-y-1 overflow-y-auto overscroll-contain p-2">
                    {matches.map(({ value, item }) => (
                        <button
                            key={value}
                            type="button"
                            aria-pressed={value === field.mapping?.itemKey}
                            disabled={mappedLabels.has(value)}
                            onClick={() => onSelect(value)}
                            className="flex w-full items-start justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm text-slate-800 hover:bg-slate-100 aria-pressed:bg-emerald-100 disabled:opacity-50"
                        >
                            <span className="min-w-0 [overflow-wrap:anywhere]">{item.text}</span>
                            <span className="shrink-0 text-xs text-slate-500" title={`Position: ${Math.round(item.x)}, ${Math.round(item.y)}`}>
                                Page {item.page + 1}
                                {mappedLabels.has(value) && <span className="block text-right">Mapped to {mappedLabels.get(value)}</span>}
                                {locations.get(`${item.page}|${item.text}`) > 1 && (
                                    <span className="block text-right">{Math.round(item.x)}, {Math.round(item.y)}</span>
                                )}
                            </span>
                        </button>
                    ))}
                    {!matches.length && <p role="status" className="p-3 text-sm text-slate-600">No matching PDF text.</p>}
                </div>
                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-200 p-3">
                    {field.mapping && <CmButton type="button" variant="outline" size="sm" onClick={() => onSelect('')}>Remove mapping</CmButton>}
                    <CmButton type="button" variant="outline" size="sm" onClick={onClose}>Cancel</CmButton>
                </div>
            </div>
        </dialog>
    );
}

export default OfferPdfFieldMapping;
