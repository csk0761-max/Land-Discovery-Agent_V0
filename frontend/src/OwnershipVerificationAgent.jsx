import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, CloudUpload as UploadCloud, Search, FileImage, Download, Save, MessageSquareText, DatabaseZap, LayoutList, Layers } from 'lucide-react';
import './OwnershipVerificationAgent.css';
import { apiUrl, authHeaders } from './api';

export default function OwnershipVerificationAgent() {
    const navigate = useNavigate();
    
    const [surveyInput, setSurveyInput] = useState('');
    const [selectedState, setSelectedState] = useState('Chhattisgarh');
    const [uploadedImage, setUploadedImage] = useState(null);
    const [isScraping, setIsScraping] = useState(false);
    const [hasData, setHasData] = useState(false);
    const [result, setResult] = useState(null);
    const [error, setError] = useState('');
    const [agentQuestion, setAgentQuestion] = useState('');
    const [agentAnswer, setAgentAnswer] = useState('');
    const [isAskingAgent, setIsAskingAgent] = useState(false);
    const [chatMessages, setChatMessages] = useState([
        {
            role: 'assistant',
            text: 'Ask me anything about the fetched revenue records. I can summarize ownership, spot gaps, compare survey numbers, or inspect record links when needed.',
        },
    ]);
    const chatScrollRef = useRef(null);

    const [cgAdminOptions, setCgAdminOptions] = useState(null);
    const [cgAdminSelection, setCgAdminSelection] = useState({
        district_code: '',
        tehsil_code: '',
        ri_code: '',
        village_code: '',
        search_mode: 'location', // 'location' or 'khasra_id'
    });
    const [isFetchingCgOptions, setIsFetchingCgOptions] = useState(false);

    useEffect(() => {
        if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
        }
    }, [chatMessages, isAskingAgent]);

    const surveyNumbers = useMemo(() => {
        const tokens = (surveyInput || '')
            .split(/[\n,;]+/)
            .flatMap((chunk) => chunk.split(/\s+/))
            .map((token) => token.trim())
            .filter(Boolean);

        const seen = new Set();
        const unique = [];
        for (const token of tokens) {
            if (seen.has(token)) continue;
            seen.add(token);
            unique.push(token);
        }
        return unique;
    }, [surveyInput]);

    const records = result?.khasra_records || [];
    const validRecords = useMemo(() => records.filter((record) => !record.error), [records]);

    const dataInsights = useMemo(() => {
        const totalAreaHa = validRecords.reduce((sum, record) => {
            const area = Number(record.area_hectare);
            return Number.isFinite(area) ? sum + area : sum;
        }, 0);
        const totalAreaAcres = validRecords.reduce((sum, record) => {
            const area = Number(record.area_acres);
            return Number.isFinite(area) ? sum + area : sum;
        }, 0);
        const governmentRecords = validRecords.filter((record) => {
            const text = `${record.owner || ''} ${record.owner_details || ''} ${record.holding_right || ''}`.toLowerCase();
            return text.includes('राजस्व') || text.includes('शासकीय') || text.includes('govt') || text.includes('government');
        });
        const missingCriticalFields = validRecords.flatMap((record) => {
            const missing = [];
            if (!record.owner_details && !record.owner) missing.push('owner');
            if (!record.holding_right) missing.push('धारणाधिकार');
            if (!record.map_url) missing.push('नक्शा');
            if (!record.digitally_signed_khasra_pii_url) missing.push('digital PII');
            if (!record.deed_details_url) missing.push('deed link');
            return missing.length ? [{ khasra: record.khasra_no || record.survey_no, missing }] : [];
        });

        return {
            totalAreaHa,
            totalAreaAcres,
            governmentRecords,
            missingCriticalFields,
            hasErrors: records.some((record) => record.error),
        };
    }, [records, validRecords]);

    useEffect(() => {
        setError('');
        setResult(null);
        setHasData(false);
        if (selectedState !== 'Chhattisgarh') {
            setCgAdminOptions(null);
            setCgAdminSelection({
                district_code: '',
                tehsil_code: '',
                ri_code: '',
                village_code: '',
                search_mode: 'location',
            });
            return;
        }

        const loadDefaults = async () => {
            setIsFetchingCgOptions(true);
            try {
                const response = await fetch(apiUrl('/revenue/chhattisgarh/admin-options'), {
                    headers: authHeaders(),
                });
                if (!response.ok) {
                    throw new Error('Failed to load Chhattisgarh revenue hierarchy.');
                }
	                const data = await response.json();
	                setCgAdminOptions(data);
	                setCgAdminSelection((prev) => ({
	                    ...prev,
	                    district_code: data.selected?.district_code || '',
	                    tehsil_code: data.selected?.tehsil_code || '',
	                    ri_code: data.selected?.ri_code || '',
	                    village_code: '',
	                }));
	            } catch (err) {
	                console.error(err);
	                setError(err.message || 'Failed to load Chhattisgarh revenue hierarchy.');
	            } finally {
                setIsFetchingCgOptions(false);
            }
        };

        loadDefaults();
    }, [selectedState]);

    const handleImageUpload = (e) => {
        const file = e.target.files[0];
        if (file) {
            setUploadedImage(URL.createObjectURL(file));
        }
    };

	    const refreshCgOptions = async (selection) => {
	        setIsFetchingCgOptions(true);
	        try {
            const params = new URLSearchParams();
            if (selection.district_code) params.set('district_code', selection.district_code);
            if (selection.tehsil_code) params.set('tehsil_code', selection.tehsil_code);
            if (selection.ri_code) params.set('ri_code', selection.ri_code);

            const query = params.toString();
            const response = await fetch(apiUrl(`/revenue/chhattisgarh/admin-options${query ? `?${query}` : ''}`), {
                headers: authHeaders(),
            });

            if (!response.ok) {
                throw new Error('Failed to load Chhattisgarh revenue hierarchy.');
            }

	            const data = await response.json();
	            setCgAdminOptions(data);
	            setCgAdminSelection((prev) => ({
	                ...prev,
	                district_code: selection.district_code || data.selected?.district_code || '',
	                tehsil_code: selection.tehsil_code || data.selected?.tehsil_code || '',
	                ri_code: selection.ri_code || data.selected?.ri_code || '',
	                village_code: selection.village_code ?? '',
	            }));
	        } catch (err) {
	            console.error(err);
	            setError(err.message || 'Failed to load Chhattisgarh revenue hierarchy.');
	        } finally {
            setIsFetchingCgOptions(false);
        }
    };

    const handleScrape = async () => {
        setError('');
        setIsScraping(true);
            setHasData(false);
            setResult(null);
            setAgentAnswer('');

            try {
	            if (
	                selectedState === 'Chhattisgarh'
	                && cgAdminSelection.search_mode === 'location'
	                && (!cgAdminSelection.district_code || !cgAdminSelection.tehsil_code || !cgAdminSelection.village_code)
	            ) {
	                throw new Error('Select district, tehsil, and village before launching the Bhuiyan scraper.');
	            }
            if (!surveyNumbers.length) {
                if (uploadedImage) {
                    throw new Error('Image OCR is not wired up yet. Please paste survey numbers to run the lookup.');
                }
                throw new Error('Enter at least one survey number to run the ownership lookup.');
            }

	            const response = await fetch(apiUrl('/revenue/survey-ownership'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...authHeaders(),
                },
                body: JSON.stringify({
                    state: selectedState,
                    survey_numbers: surveyNumbers,
                    admin_hierarchy: selectedState === 'Chhattisgarh' ? cgAdminSelection : null,
                }),
            });

            if (!response.ok) {
                let detail = 'Ownership lookup failed.';
                try {
                    const data = await response.json();
                    detail = data?.detail || detail;
                } catch {
                    // ignore JSON parse errors
                }
                throw new Error(detail);
            }

            const data = await response.json();
            setResult(data);
            setHasData(Boolean(data?.khasra_records?.length));
            setAgentQuestion('');
            setAgentAnswer(buildAgentBrief(data?.khasra_records || []));
            setChatMessages([
                {
                    role: 'assistant',
                    text: 'I have the records. Ask about ownership, documents, area, or links and I’ll check them for you.',
                },
            ]);
            if (data?.admin_options) {
                setCgAdminOptions(data.admin_options);
            }
            if (data?.requires_admin_selection) {
                setError(data?.warning || 'Select district/tehsil/RI/village to run the official lookup.');
            }
        } catch (err) {
            console.error(err);
            setError(err.message || 'Ownership lookup failed.');
        } finally {
            setIsScraping(false);
        }
    };

    const formatAreaHa = (record) => {
        if (record?.area_hectare !== undefined && record?.area_hectare !== null) {
            return `${record.area_hectare}`;
        }
        if (record?.area_acres !== undefined && record?.area_acres !== null) {
            const ha = Number(record.area_acres) * 0.404686;
            if (Number.isFinite(ha)) return ha.toFixed(4);
        }
        return '—';
    };

    const displayValue = (value) => {
        if (value === undefined || value === null || value === '') return '—';
        return value;
    };

    const recordDetailRows = (record) => [
        ['भूस्वामी', record.owner_details || record.owner],
        ['भूमि अहस्तांतरणीय / बैंक ऋण', record.land_transfer_restriction || record.mortgage_or_bank_loan_details],
        ['धारणाधिकार', record.holding_right],
        ['मूल खसरा / अन्य खसरा', record.other_khasra_details],
        ['नामांतरण पूर्व भूस्वामी विवरण', record.mutation_previous_owner_details],
        ['नक्शा देखें', record.map_url ? 'देखें' : '', record.map_url],
        ['Deed Number / पंजीयन ब्योरा', record.deed_number, record.deed_details_url],
        ['डिजिटल हस्ताक्षरित खसरा-PII', record.digitally_signed_khasra_pii, record.digitally_signed_khasra_pii_url],
        ['डिजिटल हस्ताक्षरित खतौनी-BI', record.digitally_signed_khatauni_bi, record.digitally_signed_khatauni_bi_url],
        ['खसरा-PII खण्ड-2 (फसल विवरण)', record.khasra_pii_khand_2_crop_details, record.khasra_pii_khand_2_crop_details_url],
        ['खसरा-PII खण्ड-2 (पूर्व वर्ष फसल विवरण)', record.khasra_pii_khand_2_previous_crop_details, record.khasra_pii_khand_2_previous_crop_details_url],
    ];

    const formatNumber = (value, digits = 2) => {
        if (!Number.isFinite(value)) return '0';
        return value.toLocaleString('en-IN', { maximumFractionDigits: digits });
    };

    const recordTitle = (record) => `Khasra ${record.khasra_no || record.survey_no || record.khasra_id || '—'}`;

    const extractFatherName = (record) => {
        const text = `${record.owner_details || ''} ${record.owner || ''}`;
        const match = text.match(/(?:s\/o|d\/o|w\/o|father[:\s-]*)([^,;()\n]+)/i);
        return match ? match[1].trim() : '—';
    };

    const recordLinks = (record) => [
        ['Map', record.map_url],
        ['Deed', record.deed_details_url],
        ['PII', record.digitally_signed_khasra_pii_url],
        ['BI', record.digitally_signed_khatauni_bi_url],
        ['Log', record.log_report_url],
        ['Napix', record.napix_details_url],
    ].filter(([, url]) => url);

    const activeMapRecord = records.find((record) => record.map_url);
    const activeMapUrl = activeMapRecord?.map_url || '';
    const activeMapTitle = activeMapRecord
        ? `Survey ${activeMapRecord.khasra_no || activeMapRecord.survey_no || activeMapRecord.khasra_id || '—'}`
        : 'No map available yet';

    const parseAgentAnswer = (text) => {
        const raw = (text || '').trim();
        const step1Match = raw.match(/Step 1:\s*what it planned([\s\S]*?)(?=Step 2:\s*which links it opened|Step 3:\s*final answer|$)/i);
        const step2Match = raw.match(/Step 2:\s*which links it opened([\s\S]*?)(?=Step 3:\s*final answer|$)/i);
        const step3Match = raw.match(/Step 3:\s*final answer([\s\S]*)$/i);

        return {
            step1: (step1Match?.[1] || '').trim(),
            step2: (step2Match?.[1] || '').trim(),
            step3: (step3Match?.[1] || raw).trim(),
            fallback: !step1Match && !step2Match && !step3Match,
        };
    };

    const buildAgentBrief = (sourceRecords = records) => {
        const usable = sourceRecords.filter((record) => !record.error);
        if (!usable.length) {
            return 'No verified records are available yet. Run the scraper with a valid village and survey/khasra number.';
        }

        const totalHa = usable.reduce((sum, record) => {
            const area = Number(record.area_hectare);
            return Number.isFinite(area) ? sum + area : sum;
        }, 0);
        const stateOwned = usable.filter((record) => {
            const text = `${record.owner || ''} ${record.owner_details || ''} ${record.holding_right || ''}`.toLowerCase();
            return text.includes('राजस्व') || text.includes('शासकीय') || text.includes('govt') || text.includes('government');
        });
        const missingDocs = usable.filter((record) => !record.map_url || !record.digitally_signed_khasra_pii_url || !record.deed_details_url);

        return [
            `Diligence brief: ${usable.length} record(s) loaded, total mapped area ${formatNumber(totalHa)} ha.`,
            stateOwned.length
                ? `Ownership signal: ${stateOwned.map(recordTitle).join(', ')} appears government/revenue-linked. Treat these as high-priority legal review items.`
                : 'Ownership signal: no obvious government/revenue owner flag found in the fetched records.',
            missingDocs.length
                ? `Document gaps: ${missingDocs.map(recordTitle).join(', ')} is missing at least one map, PII, or deed link.`
                : 'Document coverage: map, digital PII, and deed links are present for all fetched records.',
            'Try: "summarize risk", "show map links", "which are government owned", or "missing documents".',
        ].join('\n\n');
    };

    const answerAgentQuestion = async (questionOverride = agentQuestion) => {
        const question = (questionOverride || agentQuestion).trim();
        if (!question) {
            setAgentAnswer(buildAgentBrief());
            return;
        }

        if (!validRecords.length) {
            setAgentAnswer('No fetched records are available to analyze yet.');
            return;
        }

        setIsAskingAgent(true);
        setChatMessages((prev) => [...prev, { role: 'user', text: question }]);
        try {
            const response = await fetch(apiUrl('/revenue/chat'), {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...authHeaders(),
                },
                body: JSON.stringify({
                    records: validRecords,
                    question: question,
                }),
            });

            if (!response.ok) {
                throw new Error('Failed to get answer from AI agent.');
            }

            const data = await response.json();
            setAgentAnswer(data.answer);
            setAgentQuestion('');
            setChatMessages((prev) => [...prev, { role: 'assistant', text: data.answer }]);
        } catch (err) {
            console.error(err);
            // Fallback to local logic if API fails
            localAnswerAgentQuestion(question);
            setChatMessages((prev) => [...prev, { role: 'assistant', text: agentAnswer || buildAgentBrief() }]);
        } finally {
            setIsAskingAgent(false);
        }
    };

    const localAnswerAgentQuestion = (questionText) => {
        const question = questionText.toLowerCase();
        
        if (question.includes('government') || question.includes('govt') || question.includes('state') || question.includes('शासकीय') || question.includes('राजस्व')) {
            const items = dataInsights.governmentRecords;
            setAgentAnswer(items.length
                ? `Government/revenue-linked records:\n${items.map((record) => `• ${recordTitle(record)}: ${record.owner || '—'} (${record.holding_right || 'no धारणाधिकार value'})`).join('\n')}`
                : 'No government/revenue-linked ownership signal was found in the fetched records.'
            );
            return;
        }

        if (question.includes('area') || question.includes('hectare') || question.includes('acre') || question.includes('रकबा')) {
            setAgentAnswer([
                `Total area: ${formatNumber(dataInsights.totalAreaHa, 4)} ha (${formatNumber(dataInsights.totalAreaAcres, 2)} acres).`,
                ...validRecords.map((record) => `• ${recordTitle(record)}: ${displayValue(record.area_hectare)} ha, owner ${record.owner || '—'}`),
            ].join('\n'));
            return;
        }

        if (question.includes('missing') || question.includes('gap') || question.includes('document') || question.includes('pii') || question.includes('deed')) {
            const missing = dataInsights.missingCriticalFields;
            setAgentAnswer(missing.length
                ? `Missing document/data checks:\n${missing.map((item) => `• Khasra ${item.khasra}: ${item.missing.join(', ')}`).join('\n')}`
                : 'No critical map, digital PII, deed, owner, or धारणाधिकार gaps detected in the fetched records.'
            );
            return;
        }

        if (question.includes('map') || question.includes('naksha') || question.includes('नक्शा')) {
            setAgentAnswer(validRecords.map((record) => `• ${recordTitle(record)}: ${record.map_url || 'No map link returned'}`).join('\n'));
            return;
        }

        if (question.includes('risk') || question.includes('flag') || question.includes('issue') || question.includes('legal')) {
            const riskLines = validRecords.map((record) => {
                const flags = [];
                const text = `${record.owner || ''} ${record.owner_details || ''} ${record.holding_right || ''}`.toLowerCase();
                if (text.includes('राजस्व') || text.includes('शासकीय') || text.includes('govt') || text.includes('government')) flags.push('government/revenue ownership');
                if (!record.map_url) flags.push('missing map link');
                if (!record.digitally_signed_khasra_pii_url) flags.push('missing signed PII');
                if (!record.deed_details_url) flags.push('missing deed details link');
                if (!record.holding_right) flags.push('missing धारणाधिकार');
                return `• ${recordTitle(record)}: ${flags.length ? flags.join(', ') : 'no obvious data risk flags'}`;
            });
            setAgentAnswer(`Risk scan:\n${riskLines.join('\n')}`);
            return;
        }

        if (question.includes('owner') || question.includes('भूस्वामी')) {
            setAgentAnswer(validRecords.map((record) => `• ${recordTitle(record)}: ${record.owner_details || record.owner || 'No owner returned'}`).join('\n'));
            return;
        }

        setAgentAnswer([
            buildAgentBrief(),
            `\nClosest record snapshot:\n${validRecords.map((record) => `• ${recordTitle(record)}: owner ${record.owner || '—'}, ${record.holding_right || 'no धारणाधिकार'}, area ${displayValue(record.area_hectare)} ha`).join('\n')}`,
        ].join('\n'));
    };

    const applyQuickQuestion = (question) => {
        setAgentQuestion(question);
        answerAgentQuestion(question);
    };

    const handleAgentKeyDown = (event) => {
        if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            if (!isAskingAgent && agentQuestion.trim() && hasData) {
                answerAgentQuestion();
            }
        }
    };

    const renderAssistantText = (text) => {
        const parsed = parseAgentAnswer(text);
        if (parsed.fallback) {
            return <div className="ova-chat-assistant-text">{text}</div>;
        }
        return (
            <div className="ova-chat-step-stack">
                <div className="ova-chat-step-block">
                    <div className="ova-chat-step-heading">Step 1: what it planned</div>
                    <div className="ova-chat-step-copy">{parsed.step1 || 'No plan returned.'}</div>
                </div>
                <div className="ova-chat-step-block">
                    <div className="ova-chat-step-heading">Step 2: which links it opened</div>
                    <div className="ova-chat-step-copy">{parsed.step2 || 'No links opened.'}</div>
                </div>
                <div className="ova-chat-step-block">
                    <div className="ova-chat-step-heading">Step 3: final answer</div>
                    <div className="ova-chat-step-copy">{parsed.step3 || 'No final answer returned.'}</div>
                </div>
            </div>
        );
    };

    return (
        <div className="ova-container">
            {/* Column 1: Inputs & Parameters */}
            <div className="ova-col-input">
                <div className="ova-header">
                    <button onClick={() => navigate('/')} className="ova-back-btn">
                        <ArrowLeft size={16} /> Hub
                    </button>
                    <h2 className="ova-title">Ownership Verification</h2>
                    <span className="ova-subtitle">Portal data extraction & registry cross-check</span>
                </div>

                <div className="ova-card">
                    <div className="ova-card-title"><Layers size={16} /> Extraction Rules</div>
                    <div className="ova-input-group">
                        <label className="ova-label">State / Portal</label>
                        <select 
                            className="ova-input"
                            value={selectedState}
                            onChange={(e) => setSelectedState(e.target.value)}
                        >
                            <option value="Chhattisgarh">Chhattisgarh (Bhuiyan)</option>
                            <option value="Rajasthan">Rajasthan (Apna Khata)</option>
                        </select>
                    </div>
                    {selectedState === 'Chhattisgarh' && (
                        <div className="ova-input-group" style={{ marginTop: '1rem' }}>
                            <div style={{ display: 'flex', gap: '1rem', marginBottom: '0.75rem', borderBottom: '1px solid #e2e8f0', paddingBottom: '0.5rem' }}>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', cursor: 'pointer', fontWeight: cgAdminSelection.search_mode === 'location' ? 600 : 400, color: cgAdminSelection.search_mode === 'location' ? '#0f172a' : '#64748b' }}>
                                    <input 
                                        type="radio" 
                                        name="search_mode" 
                                        checked={cgAdminSelection.search_mode === 'location'} 
                                        onChange={() => setCgAdminSelection(p => ({...p, search_mode: 'location'}))}
                                    /> Location Search
                                </label>
                                <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.8rem', cursor: 'pointer', fontWeight: cgAdminSelection.search_mode === 'khasra_id' ? 600 : 400, color: cgAdminSelection.search_mode === 'khasra_id' ? '#0f172a' : '#64748b' }}>
                                    <input 
                                        type="radio" 
                                        name="search_mode" 
                                        checked={cgAdminSelection.search_mode === 'khasra_id'} 
                                        onChange={() => setCgAdminSelection(p => ({...p, search_mode: 'khasra_id'}))}
                                    /> Khasra ID Search
                                </label>
                            </div>

                            {cgAdminSelection.search_mode === 'location' ? (
                                <div style={{ display: 'grid', gap: '0.5rem' }}>
                                    <label className="ova-label" style={{ fontSize: '0.7rem', color: '#64748b', textTransform: 'uppercase' }}>District → Tehsil → Village</label>
	                                    <select
	                                        className="ova-input"
	                                        value={cgAdminSelection.district_code}
	                                        disabled={isFetchingCgOptions || !cgAdminOptions?.districts?.length}
	                                        onChange={(e) => {
	                                            const district_code = e.target.value;
	                                            const next = {
	                                                ...cgAdminSelection,
	                                                district_code,
	                                                tehsil_code: '',
	                                                ri_code: '',
	                                                village_code: '',
	                                            };
	                                            setCgAdminSelection(next);
	                                            setCgAdminOptions((prev) => (prev ? { ...prev, tehsils: [], ris: [], villages: [] } : prev));
	                                            if (district_code) refreshCgOptions(next);
	                                        }}
	                                    >
                                        <option value="">Select district…</option>
                                        {(cgAdminOptions?.districts || []).map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                                {opt.label || opt.text || opt.value}
                                            </option>
                                        ))}
                                    </select>
	                                    <select
	                                        className="ova-input"
	                                        value={cgAdminSelection.tehsil_code}
	                                        disabled={isFetchingCgOptions || !cgAdminOptions?.tehsils?.length}
	                                        onChange={(e) => {
	                                            const tehsil_code = e.target.value;
	                                            const next = {
	                                                ...cgAdminSelection,
	                                                tehsil_code,
	                                                ri_code: '',
	                                                village_code: '',
	                                            };
	                                            setCgAdminSelection(next);
	                                            setCgAdminOptions((prev) => (prev ? { ...prev, ris: [], villages: [] } : prev));
	                                            if (tehsil_code) refreshCgOptions(next);
	                                        }}
	                                    >
                                        <option value="">Select tehsil…</option>
                                        {(cgAdminOptions?.tehsils || []).map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                                {opt.label || opt.text || opt.value}
                                            </option>
                                        ))}
                                    </select>
	                                    {cgAdminOptions?.ris?.length ? (
	                                        <select
	                                            className="ova-input"
	                                            value={cgAdminSelection.ri_code}
	                                            disabled={isFetchingCgOptions}
	                                            onChange={(e) => {
	                                                const ri_code = e.target.value;
	                                                const next = {
	                                                    ...cgAdminSelection,
	                                                    ri_code,
	                                                    village_code: '',
	                                                };
	                                                setCgAdminSelection(next);
	                                                setCgAdminOptions((prev) => (prev ? { ...prev, villages: [] } : prev));
	                                                if (ri_code) refreshCgOptions(next);
	                                            }}
	                                        >
	                                            <option value="">Select RI…</option>
	                                            {(cgAdminOptions?.ris || []).map((opt) => (
	                                                <option key={opt.value} value={opt.value}>
	                                                    {opt.label || opt.text || opt.value}
	                                                </option>
	                                            ))}
	                                        </select>
	                                    ) : (
	                                        cgAdminSelection.tehsil_code && (
	                                            <div style={{ fontSize: '0.75rem', color: '#64748b' }}>
	                                                RI is not required for this Bhuiyan selection; choose a village below.
	                                            </div>
	                                        )
	                                    )}
                                    <select
                                        className="ova-input"
                                        value={cgAdminSelection.village_code}
                                        disabled={isFetchingCgOptions || !cgAdminOptions?.villages?.length}
                                        onChange={(e) => setCgAdminSelection((prev) => ({ ...prev, village_code: e.target.value }))}
                                    >
                                        <option value="">Select village…</option>
                                        {(cgAdminOptions?.villages || []).map((opt) => (
                                            <option key={opt.value} value={opt.value}>
                                                {opt.label || opt.text || opt.value}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                            ) : (
                                <div style={{ padding: '0.5rem', background: '#f8fafc', borderRadius: '6px', border: '1px dashed #cbd5e1', fontSize: '0.8rem', color: '#475569' }}>
                                    Search directly using the 10-digit <strong>Khasra ID</strong> (found in report footers or official records).
                                </div>
                            )}
                            
	                            <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: '0.5rem' }}>
	                                {isFetchingCgOptions ? 'Refreshing portal status…' : (cgAdminSelection.search_mode === 'location' ? 'Required: district, tehsil, village, and survey/khasra number.' : 'Required: numeric Khasra ID.')}
	                            </div>
                        </div>
                    )}
                </div>

                <div className="ova-card">
                    <div className="ova-card-title"><DatabaseZap size={16} /> Target Inputs</div>
                    <div className="ova-input-group">
                        <label className="ova-label">
                            {selectedState === 'Chhattisgarh' && cgAdminSelection.search_mode === 'khasra_id' 
                                ? 'Khasra ID(s)' 
                                : 'Survey / Khasra Numbers'}
                        </label>
                        <textarea 
                            className="ova-input" 
                            rows="4" 
                            placeholder={selectedState === 'Chhattisgarh' && cgAdminSelection.search_mode === 'khasra_id' 
                                ? "e.g. 2652195000" 
                                : "e.g. 124, 125/1, 140... or paste raw text"}
                            value={surveyInput}
                            onChange={(e) => setSurveyInput(e.target.value)}
                        ></textarea>
                    </div>
                    
                    <div style={{ textAlign: 'center', margin: '0.5rem 0', color: '#94a3b8', fontSize: '0.8rem' }}>— OR —</div>

                    <div className="ova-input-group">
                        <label className="ova-label">Upload Screen / Image</label>
                        <div className="ova-file-drop" onClick={() => document.getElementById('screen-upload').click()}>
                            <UploadCloud size={24} style={{ marginBottom: '8px', color: '#0284c7' }} />
                            <div>{uploadedImage ? 'Image inserted (Click to change)' : 'Click to upload screenshot'}</div>
                            <input 
                                type="file" 
                                id="screen-upload" 
                                style={{ display: 'none' }} 
                                accept="image/*"
                                onChange={handleImageUpload}
                            />
                        </div>
                    </div>
                </div>

                <button 
                    className="ova-btn-primary" 
                    onClick={handleScrape}
                    disabled={isScraping || (!surveyNumbers.length && !uploadedImage)}
                    style={{ marginTop: 'auto' }}
                >
                    {isScraping ? (
                        <>Extracting Records...</>
                    ) : (
                        <><Search size={16} /> Launch Scraper</>
                    )}
                </button>
                {error && (
                    <div style={{ marginTop: '0.75rem', color: '#b91c1c', fontSize: '0.85rem', lineHeight: 1.4 }}>
                        {error}
                    </div>
                )}
            </div>

            {/* Column 2: Data Display */}
            <div className="ova-col-data">
                <div className="ova-table-wrapper">
                    <div className="ova-table-header">
                        <div style={{ fontWeight: 600, color: '#0f172a', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <LayoutList size={18} /> Extracted Revenue Records
                        </div>
                        {hasData && (
                            <span style={{ fontSize: '0.8rem', color: '#10b981', background: 'rgba(16, 185, 129, 0.1)', padding: '0.2rem 0.6rem', borderRadius: '12px' }}>
                                Found {records.length} records
                            </span>
                        )}
                    </div>
                    {result?.status && (
                        <div style={{ padding: '0.75rem 1rem', borderBottom: '1px solid #e2e8f0', fontSize: '0.85rem', color: '#475569' }}>
                            <div style={{ fontWeight: 600, color: '#0f172a' }}>{result.status}</div>
                            {result?.warning && <div style={{ marginTop: '0.25rem' }}>{result.warning}</div>}
                        </div>
                    )}
                    
                    <div className="ova-table-content">
                        {isScraping ? (
                            <div className="ova-empty-state">
                                <Search size={32} className="spin-inline" style={{ animation: 'spin 2s linear infinite' }} />
                                <div>Querying state revenue portal...</div>
                            </div>
	                        ) : hasData ? (
	                            <div style={{ display: 'grid', gap: '1rem' }}>
	                                <table className="ova-record-table">
	                                    <thead>
	                                        <tr style={{ textAlign: 'left', borderBottom: '2px solid #e2e8f0' }}>
	                                            <th>Survey Number</th>
	                                            <th>Owner Details</th>
	                                            <th>Area (Ha / Acres)</th>
	                                            <th>Father Name</th>
	                                            <th>Record Links</th>
	                                        </tr>
	                                    </thead>
	                                    <tbody>
	                                        {records.map((record) => (
	                                            <tr key={record.khasra_id || record.khasra_no || record.survey_no} style={{ borderBottom: '1px solid #f1f5f9' }}>
	                                                <td style={{ padding: '0.75rem', fontWeight: 500 }}>
	                                                    {record.map_url ? (
	                                                        <a href={record.map_url} target="_blank" rel="noreferrer">{record.khasra_no || record.survey_no || '—'}</a>
	                                                    ) : (
	                                                        record.khasra_no || record.survey_no || '—'
	                                                    )}
	                                                </td>
	                                                <td style={{ padding: '0.75rem', whiteSpace: 'pre-wrap' }}>{record.owner_details || record.owner || '—'}</td>
	                                                <td style={{ padding: '0.75rem' }}>
	                                                    {record.area_hectare || record.area_acres
	                                                        ? `${displayValue(record.area_hectare)} ha / ${displayValue(record.area_acres)} acres`
	                                                        : '—'}
	                                                </td>
	                                                <td style={{ padding: '0.75rem' }}>{extractFatherName(record)}</td>
	                                                <td style={{ padding: '0.75rem' }}>
	                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
	                                                        {recordLinks(record).length ? recordLinks(record).map(([label, url]) => (
	                                                            <a
	                                                                key={`${record.khasra_id || record.khasra_no || record.survey_no}-${label}`}
	                                                                href={url}
	                                                                target="_blank"
	                                                                rel="noreferrer"
	                                                                className="ova-record-link-chip"
	                                                            >
	                                                                {label}
	                                                            </a>
	                                                        )) : <span style={{ color: '#94a3b8' }}>—</span>}
	                                                    </div>
	                                                </td>
	                                            </tr>
	                                        ))}
	                                    </tbody>
	                                </table>
	                                        {records.map((record) => (
	                                    <div key={`details-${record.khasra_id || record.khasra_no || record.survey_no}`} style={{ border: '1px solid #e2e8f0', borderRadius: '8px', overflow: 'hidden' }}>
	                                        <div style={{ padding: '0.75rem', background: '#f8fafc', fontWeight: 600, color: '#0f172a' }}>
	                                            Details for Khasra {record.khasra_no || record.survey_no || '—'}
	                                        </div>
	                                        <table className="ova-detail-table">
	                                            <tbody>
	                                                {recordDetailRows(record).map(([label, value, url]) => (
	                                                    <tr key={label} style={{ borderTop: '1px solid #f1f5f9' }}>
	                                                        <td className="ova-detail-label">{label}</td>
	                                                        <td className="ova-detail-value">
	                                                            {url ? (
	                                                                <a href={url} target="_blank" rel="noreferrer">
	                                                                    {displayValue(value)}
	                                                                </a>
	                                                            ) : (
	                                                                displayValue(value)
	                                                            )}
	                                                        </td>
	                                                    </tr>
	                                                ))}
	                                            </tbody>
	                                        </table>
	                                    </div>
	                                ))}
	                            </div>
	                        ) : (
                            <div className="ova-empty-state">
                                <FileImage size={48} />
                                <div>No records extracted yet. Run the scraper to populate fields.</div>
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Column 3: AI Query & Actions */}
            <div className="ova-col-action">
                <div style={{ marginBottom: '1.5rem' }}>
                    <h3 style={{ fontSize: '1.1rem', margin: '0 0 0.25rem 0', color: '#0f172a' }}>Data Operations</h3>
                    <span style={{ fontSize: '0.8rem', color: '#475569' }}>Export or query scraped intelligence</span>
                </div>

                <div className="ova-card">
                    <div className="ova-card-title">Save & Export</div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                        <button className="ova-btn-secondary" disabled={!hasData}>
                            <Save size={16} /> Save Data
                        </button>
                        <button className="ova-btn-secondary" disabled={!hasData}>
                            <Download size={16} /> CSV Export
                        </button>
                    </div>
                </div>

                <div className="ova-card">
                    <div className="ova-card-title"><Layers size={16} /> Map Preview</div>
                    {activeMapUrl ? (
                        <div className="ova-map-preview">
                            <div className="ova-map-preview-header">
                                <div>
                                    <div className="ova-map-preview-title">{activeMapTitle}</div>
                                    <div className="ova-map-preview-subtitle">Auto-opened from the fetched record map link</div>
                                </div>
                                <a className="ova-map-open-link" href={activeMapUrl} target="_blank" rel="noreferrer">
                                    Open
                                </a>
                            </div>
                            <iframe
                                title={activeMapTitle}
                                src={activeMapUrl}
                                className="ova-map-iframe"
                            />
                        </div>
                    ) : (
                        <div className="ova-map-empty">
                            Run the scraper and this box will show the record map automatically.
                        </div>
                    )}
                </div>

	                <div className="ova-card" style={{ flex: 1, marginBottom: 0 }}>
	                    <div className="ova-card-title"><MessageSquareText size={16} /> Analyst Query</div>
	                    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>
                        <div className="ova-agent-response" ref={chatScrollRef}>
                            <div className="ova-chat-thread">
                                {chatMessages.map((message, index) => (
                                    <div key={`${message.role}-${index}`} className={`ova-chat-row ova-chat-${message.role}`}>
                                        <div className="ova-chat-bubble">
                                            {message.role === 'assistant' ? renderAssistantText(message.text) : <div className="ova-chat-user-text">{message.text}</div>}
                                        </div>
                                    </div>
                                ))}
                                {isAskingAgent && (
                                    <div className="ova-chat-row ova-chat-assistant">
                                        <div className="ova-chat-bubble ova-chat-bubble-pending">
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', color: '#64748b' }}>
                                                <div className="ova-spinner" style={{ width: '18px', height: '18px', border: '3px solid #e2e8f0', borderTopColor: '#0284c7', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
                                                <div>Checking the records...</div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
	                        </div>
	                        {hasData && (
	                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.4rem' }}>
	                                {['summarize risk', 'which are government owned', 'missing documents', 'show map links', 'total area'].map((question) => (
	                                    <button
	                                        key={question}
	                                        type="button"
	                                        className="ova-agent-chip"
	                                        onClick={() => applyQuickQuestion(question)}
	                                    >
	                                        {question}
	                                    </button>
	                                ))}
	                            </div>
	                        )}
	                        <div className="ova-input-group">
                            <textarea 
                                className="ova-input" 
                                rows="3" 
                                placeholder="Ask about the scraped data..."
                                value={agentQuestion}
                                onChange={(event) => setAgentQuestion(event.target.value)}
                                onKeyDown={handleAgentKeyDown}
                                disabled={!hasData}
                            ></textarea>
                            <button
                                className="ova-btn-primary"
                                disabled={!hasData || isAskingAgent || !agentQuestion.trim()}
                                style={{ marginTop: '0.25rem' }}
                                onClick={() => answerAgentQuestion()}
                            >
	                                {isAskingAgent ? 'Reviewing...' : 'Send'}
                            </button>
                        </div>
                    </div>
                </div>
            </div>
            {/* Inline keyframe for spin since we didn't add it in the CSS file */}
            <style>{`
                @keyframes spin { 100% { transform: rotate(360deg); } }
            `}</style>
        </div>
    );
}
