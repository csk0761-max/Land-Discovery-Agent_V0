import React, { useMemo, useRef, useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { MapContainer, TileLayer, Marker, Popup, Polyline } from 'react-leaflet';
import 'leaflet/dist/leaflet.css';
import { ArrowLeft, BrainCircuit, Activity, Zap, Server, ChevronRight, X, FlaskConical, Link2, FileText, Globe } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './GridMappingEngine.css';
import L from 'leaflet';
import { adminHeaders, apiUrl, authHeaders } from './api';

// Fix for default marker icon in react-leaflet
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon-2x.png',
  iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-icon.png',
  shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.7.1/images/marker-shadow.png',
});

// Custom icon for Substations
const gssIcon = new L.Icon({
    iconUrl: 'https://cdn-icons-png.flaticon.com/512/2933/2933990.png',
    iconSize: [32, 32],
    iconAnchor: [16, 32],
    popupAnchor: [0, -32],
});

export default function GridMappingEngine() {
    const [inputText, setInputText] = useState('');
    const [portalUrl, setPortalUrl] = useState('https://cspc.co.in/cspc/HomeCSPTCL.aspx');
    const [portalDomain, setPortalDomain] = useState('cspc.co.in');
    const [portalMaxPages, setPortalMaxPages] = useState('12');
    const [portalMaxDepth, setPortalMaxDepth] = useState('1');
    const [portalFastMode, setPortalFastMode] = useState(true);
    const [isScrapingPortals, setIsScrapingPortals] = useState(false);
    const [portalScrapeResult, setPortalScrapeResult] = useState(null);
    const [isImportingPdf, setIsImportingPdf] = useState(false);
    const [selectedPdfFile, setSelectedPdfFile] = useState(null);
    const [pdfImportJobId, setPdfImportJobId] = useState(null);
    const [substations, setSubstations] = useState([]);
    const [isExtracting, setIsExtracting] = useState(false);
    const [selectedDistrict, setSelectedDistrict] = useState('all');
    const [selectedGssName, setSelectedGssName] = useState('all');
    const mapRef = useRef(null);
    
    // Feasibility Analysis State
    const [isAnalyzing, setIsAnalyzing] = useState(false);
    const [analysisReport, setAnalysisReport] = useState(null);
    const [solarCapacity, setSolarCapacity] = useState('100');
    const [showCapacityInput, setShowCapacityInput] = useState(null); 
    const [activeJobId, setActiveJobId] = useState(null);

    // Hardcoded center for default view (India)
    const defaultCenter = [22.5937, 78.9629];
    const defaultZoom = 5;

    const normalizedSubstations = useMemo(() => substations.map((gss) => ({
        ...gss,
        district: gss.district || gss.district_name || gss.districtCode || 'Unknown',
        state: gss.state || 'Chhattisgarh',
    })), [substations]);

    const districtOptions = useMemo(() => {
        const values = new Set(normalizedSubstations.map((gss) => gss.district).filter(Boolean));
        return ['all', ...Array.from(values).sort((a, b) => a.localeCompare(b))];
    }, [normalizedSubstations]);

    const filteredSubstations = useMemo(() => {
        return normalizedSubstations.filter((gss) => {
            if (selectedDistrict !== 'all' && gss.district !== selectedDistrict) return false;
            if (selectedGssName !== 'all' && gss.gss_name !== selectedGssName) return false;
            return true;
        });
    }, [normalizedSubstations, selectedDistrict, selectedGssName]);

    const selectedGss = useMemo(
        () => normalizedSubstations.find((gss) => gss.gss_name === selectedGssName) || null,
        [normalizedSubstations, selectedGssName]
    );

    useEffect(() => {
        if (!mapRef.current) return;
        const map = mapRef.current;
        if (selectedGss && selectedGss.latitude && selectedGss.longitude) {
            map.setView([selectedGss.latitude, selectedGss.longitude], 12, { animate: true });
        } else if (filteredSubstations.length > 0) {
            const bounds = filteredSubstations
                .filter((gss) => gss.latitude && gss.longitude)
                .map((gss) => [gss.latitude, gss.longitude]);
            if (bounds.length > 0) {
                map.fitBounds(bounds, { padding: [40, 40], animate: true });
            }
        }
    }, [selectedGss, filteredSubstations]);

    useEffect(() => {
        fetchSubstations();
        checkActiveJobs();
    }, []);

    // Polling effect
    useEffect(() => {
        let interval;
        if (activeJobId) {
            setIsAnalyzing(true);
            interval = setInterval(async () => {
                try {
                    const res = await fetch(apiUrl(`/api/grid-engine/feasibility-status/${activeJobId}`), {
                        headers: adminHeaders(),
                    });
                    if (res.ok) {
                        const data = await res.json();
                        if (data.job.status === 'COMPLETED') {
                            setAnalysisReport(data.job.report);
                            setIsAnalyzing(false);
                            setActiveJobId(null);
                            clearInterval(interval);
                        } else if (data.job.status === 'FAILED') {
                            alert(`Feasibility analysis failed: ${data.job.error}`);
                            setIsAnalyzing(false);
                            setActiveJobId(null);
                            clearInterval(interval);
                        }
                    }
                } catch (err) {
                    console.error("Polling error", err);
                }
            }, 3000);
        }
        return () => clearInterval(interval);
    }, [activeJobId]);

    useEffect(() => {
        let interval;
        if (pdfImportJobId) {
            setIsImportingPdf(true);
            interval = setInterval(async () => {
                try {
                    const res = await fetch(apiUrl(`/api/grid-engine/feasibility-status/${pdfImportJobId}`), {
                        headers: adminHeaders(),
                    });
                    if (res.ok) {
                        const data = await res.json();
                        if (data.job.status === 'COMPLETED') {
                            let parsed = null;
                            try {
                                parsed = JSON.parse(data.job.report || '{}');
                            } catch (e) {
                                parsed = { success: true };
                            }
                            setPortalScrapeResult({
                                success: parsed.success !== false,
                                imported_count: parsed.imported_count || 0,
                                documents: parsed.records || [],
                                visited_urls: [selectedPdfFile?.name || 'uploaded.pdf'],
                            });
                            setIsImportingPdf(false);
                            setPdfImportJobId(null);
                            await fetchSubstations();
                            clearInterval(interval);
                        } else if (data.job.status === 'FAILED') {
                            setPortalScrapeResult({ success: false, error: data.job.error || 'Import failed' });
                            setIsImportingPdf(false);
                            setPdfImportJobId(null);
                            clearInterval(interval);
                        }
                    }
                } catch (err) {
                    console.error('PDF import polling error', err);
                }
            }, 1500);
        }
        return () => clearInterval(interval);
    }, [pdfImportJobId, selectedPdfFile]);

    const checkActiveJobs = async () => {
        try {
            const res = await fetch(apiUrl('/api/grid-engine/active-jobs'), {
                headers: adminHeaders(),
            });
            if (res.ok) {
                const data = await res.json();
                if (data.jobs && data.jobs.length > 0) {
                    setActiveJobId(data.jobs[0].job_id); // Poll the first active job
                }
            }
        } catch (err) {
            console.error("Failed to check active jobs", err);
        }
    };

    const fetchSubstations = async () => {
        try {
            const res = await fetch(apiUrl('/api/grid-engine/substations'), {
                headers: authHeaders(),
            });
            if (res.ok) {
                const data = await res.json();
                setSubstations(data);
                setSelectedDistrict('all');
                setSelectedGssName('all');
            }
        } catch (error) {
            console.error("Failed to fetch substations", error);
        }
    };

    const handleExtract = async () => {
        if (!inputText.trim()) return;
        
        setIsExtracting(true);
        try {
            const res = await fetch(apiUrl('/api/grid-engine/extract'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...adminHeaders() },
                body: JSON.stringify({ text: inputText })
            });
            
            const data = await res.json();
            if (data.success) {
                setInputText(''); // Clear input on success
                await fetchSubstations(); // Refresh plot
            } else {
                const errorMsg = data.error || data.detail || "Unknown error";
                alert(`Extraction failed: ${errorMsg}`);
            }
        } catch (err) {
            console.error(err);
            alert("Error communicating with AI engine.");
        } finally {
            setIsExtracting(false);
        }
    };

    const handlePortalScrape = async () => {
        if (!portalUrl.trim()) return;
        setIsScrapingPortals(true);
        setPortalScrapeResult(null);
        try {
            const body = {
                start_urls: [portalUrl.trim()],
                allowed_domains: portalDomain.trim() ? [portalDomain.trim()] : undefined,
                max_pages: Number(portalMaxPages) || 12,
                max_depth: Number(portalMaxDepth) || 1,
                fast_mode: portalFastMode,
            };
            const res = await fetch(apiUrl('/api/grid-engine/scrape-portals'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...adminHeaders() },
                body: JSON.stringify(body),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setPortalScrapeResult(data);
            } else {
                const errorMsg = data.error || data.detail || 'Unknown error';
                setPortalScrapeResult({ success: false, error: errorMsg });
            }
        } catch (err) {
            console.error(err);
            setPortalScrapeResult({ success: false, error: 'Error communicating with portal scraper.' });
        } finally {
            setIsScrapingPortals(false);
        }
    };

    const handleImportCsptclPdf = async () => {
        if (!portalUrl.trim()) return;
        setIsImportingPdf(true);
        setPortalScrapeResult(null);
        try {
            const res = await fetch(apiUrl('/api/grid-engine/import-csptcl-pdf'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...adminHeaders() },
                body: JSON.stringify({ pdf_url: portalUrl.trim() }),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setPortalScrapeResult({
                    success: true,
                    documents: data.records || [],
                    report_pdf: null,
                    report_html: null,
                    visited_urls: [portalUrl.trim()],
                    imported_count: data.imported_count || 0,
                });
                await fetchSubstations();
            } else {
                const errorMsg = data.error || data.detail || 'Unknown error';
                setPortalScrapeResult({ success: false, error: errorMsg });
            }
        } catch (err) {
            console.error(err);
            setPortalScrapeResult({ success: false, error: 'Error importing CSPTCL PDF.' });
        } finally {
            setIsImportingPdf(false);
        }
    };

    const handleLocalPdfImport = async () => {
        if (!selectedPdfFile) return;
        setIsImportingPdf(true);
        setPortalScrapeResult(null);
        try {
            const formData = new FormData();
            formData.append('file', selectedPdfFile);
            const res = await fetch(apiUrl('/api/grid-engine/import-grid-pdf-upload-async'), {
                method: 'POST',
                headers: adminHeaders(),
                body: formData,
            });
            const data = await res.json();
            if (res.ok && data.success && data.job_id) {
                setPdfImportJobId(data.job_id);
            } else {
                const errorMsg = data.error || data.detail || 'Unknown error';
                setPortalScrapeResult({ success: false, error: errorMsg });
                setIsImportingPdf(false);
            }
        } catch (err) {
            console.error(err);
            setPortalScrapeResult({ success: false, error: 'Error importing local PDF.' });
            setIsImportingPdf(false);
        } finally {
            // success path handled by polling
        }
    };

    const handleRunFeasibility = async (gss) => {
        setIsAnalyzing(true);
        setShowCapacityInput(null);
        setAnalysisReport(null);
        
        try {
            const coords = `${gss.latitude.toFixed(4)}, ${gss.longitude.toFixed(4)}`;
            const res = await fetch(apiUrl('/api/grid-engine/132kv-feasibility'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...adminHeaders() },
                body: JSON.stringify({ 
                    gss_name: gss.gss_name,
                    gss_coordinates: coords,
                    solar_capacity: `${solarCapacity} MW`
                })
            });
            
            const data = await res.json();
            if (data.success) {
                setActiveJobId(data.job_id);
            } else {
                const errorMsg = data.error || data.detail || "Unknown error";
                alert(`Feasibility analysis failed: ${errorMsg}`);
                setIsAnalyzing(false);
            }
        } catch (err) {
            console.error(err);
            alert("Error running feasibility crew.");
            setIsAnalyzing(false);
        }
    };

    return (
        <div className="gss-engine-container">
            <div className="gss-sidebar">
                <div className="gss-header">
                    <Link to="/" className="back-btn">
                        <ArrowLeft size={16} /> Hub
                    </Link>
                    <div className="gss-title">
                        <h2>Grid Mapping Engine</h2>
                        <p>AI-Powered Infrastructure Ingestion</p>
                    </div>
                </div>

                <div className="portal-scrape-box">
                    <div className="portal-scrape-title">
                        <Globe size={16} />
                        <span>Portal Scraper</span>
                    </div>
                    <input
                        className="portal-input"
                        value={portalUrl}
                        onChange={(e) => {
                            const value = e.target.value;
                            setPortalUrl(value);
                            try {
                                const parsed = new URL(value);
                                setPortalDomain(parsed.hostname);
                            } catch (err) {
                                // keep manual domain input if URL is incomplete
                            }
                        }}
                        placeholder="Paste official portal URL"
                    />
                    <input
                        className="portal-input"
                        value={portalDomain}
                        onChange={(e) => setPortalDomain(e.target.value)}
                        placeholder="Allowed domain"
                    />
                    <div className="portal-grid">
                        <input
                            className="portal-input portal-number"
                            type="number"
                            min="1"
                            value={portalMaxPages}
                            onChange={(e) => setPortalMaxPages(e.target.value)}
                            placeholder="Max pages"
                        />
                        <input
                            className="portal-input portal-number"
                            type="number"
                            min="0"
                            value={portalMaxDepth}
                            onChange={(e) => setPortalMaxDepth(e.target.value)}
                            placeholder="Depth"
                        />
                    </div>
                    <label className="portal-fast-toggle">
                        <input
                            type="checkbox"
                            checked={portalFastMode}
                            onChange={(e) => setPortalFastMode(e.target.checked)}
                        />
                        Fast mode: only crawl the entry page and PDFs
                    </label>
                    <input
                        className="portal-input"
                        type="file"
                        accept="application/pdf"
                        onChange={(e) => setSelectedPdfFile(e.target.files?.[0] || null)}
                    />
                    <button
                        className="portal-run-btn"
                        onClick={handlePortalScrape}
                        disabled={isScrapingPortals || isImportingPdf || !portalUrl.trim()}
                    >
                        {isScrapingPortals ? (
                            <><Activity className="spin-icon" size={18} /> Scraping Portals...</>
                        ) : (
                            <><Link2 size={18} /> Scrape Portal</>
                        )}
                    </button>
                    <button
                        className="portal-run-btn portal-import-btn"
                        onClick={handleImportCsptclPdf}
                        disabled={isScrapingPortals || isImportingPdf || !portalUrl.trim()}
                    >
                        {isImportingPdf ? (
                            <><Activity className="spin-icon" size={18} /> Importing PDF...</>
                        ) : (
                            <><FileText size={18} /> Import PDF to Grid</>
                        )}
                    </button>
                    <button
                        className="portal-run-btn portal-import-btn"
                        onClick={handleLocalPdfImport}
                        disabled={isScrapingPortals || isImportingPdf || !selectedPdfFile}
                    >
                        {isImportingPdf ? (
                            <><Activity className="spin-icon" size={18} /> Importing Local PDF...</>
                        ) : (
                            <><FileText size={18} /> Import Uploaded PDF</>
                        )}
                    </button>
                    <p className="portal-help">
                        Crawl the official portal, collect visible documents, or import a PDF directly into the grid map.
                    </p>
                    {portalScrapeResult && (
                        <div className={`portal-result ${portalScrapeResult.success ? 'success' : 'error'}`}>
                            {portalScrapeResult.success ? (
                                <>
                                    <div className="portal-result-line">
                                        <FileText size={14} />
                                        <span>{portalScrapeResult.imported_count != null ? `${portalScrapeResult.imported_count} substations imported` : `${portalScrapeResult.documents?.length || 0} documents collected`}</span>
                                    </div>
                                    {portalScrapeResult.report_pdf && (
                                        <div className="portal-result-line">
                                            <span>PDF report:</span>
                                            <code>{portalScrapeResult.report_pdf}</code>
                                        </div>
                                    )}
                                    {portalScrapeResult.report_html && (
                                        <div className="portal-result-line">
                                            <span>HTML report:</span>
                                            <code>{portalScrapeResult.report_html}</code>
                                        </div>
                                    )}
                                    <div className="portal-result-line">
                                        <span>Visited URLs:</span>
                                        <strong>{portalScrapeResult.visited_urls?.length || 0}</strong>
                                    </div>
                                </>
                            ) : (
                                <span>{portalScrapeResult.error || 'Scrape failed'}</span>
                            )}
                        </div>
                    )}
                </div>

                <div className="gss-ingestion-box">
                    <textarea 
                        className="gss-textarea"
                        placeholder="Paste unstructured grid data, tender documents, or map notes here to train the AI...&#10;&#10;e.g., 'A new 400kV substation is proposed at Bhadla with 2000MW capacity. It connects to Bikaner via a 50km line passing through [27.5, 72.1] and [27.9, 73.2].'"
                        value={inputText}
                        onChange={(e) => setInputText(e.target.value)}
                    />
                    <button 
                        className="process-btn" 
                        onClick={handleExtract}
                        disabled={isExtracting || !inputText.trim()}
                    >
                        {isExtracting ? (
                            <><Activity className="spin-icon" size={18}/> Processing NLP...</>
                        ) : (
                            <><BrainCircuit size={18}/> Extract & Learn Matrix</>
                        )}
                    </button>
                </div>

                <div className="gss-filter-box">
                    <div className="filter-title">District Filter</div>
                    <select
                        className="filter-select"
                        value={selectedDistrict}
                        onChange={(e) => {
                            setSelectedDistrict(e.target.value);
                            setSelectedGssName('all');
                        }}
                    >
                        {districtOptions.map((district) => (
                            <option key={district} value={district}>
                                {district === 'all' ? 'All Districts' : district}
                            </option>
                        ))}
                    </select>

                    <div className="filter-title" style={{ marginTop: '12px' }}>Jump to GSS</div>
                    <select
                        className="filter-select"
                        value={selectedGssName}
                        onChange={(e) => setSelectedGssName(e.target.value)}
                    >
                        <option value="all">Auto fit district</option>
                        {filteredSubstations.map((gss) => (
                            <option key={`${gss.gss_name}-${gss.latitude}-${gss.longitude}`} value={gss.gss_name}>
                                {gss.gss_name} {gss.district && gss.district !== 'Unknown' ? `(${gss.district})` : ''}
                            </option>
                        ))}
                    </select>
                </div>

                <div className="gss-results">
                    <div className="vault-header">
                        <h3>Learned Infrastructure Vault ({filteredSubstations.length})</h3>
                        {isAnalyzing && <div className="analyzing-pill"><FlaskConical size={12} className="spin-icon"/> CrewAI Active</div>}
                    </div>
                    
                    {filteredSubstations.map((gss, idx) => (
                        <div key={idx} className="gss-card">
                            <div className="gss-card-content">
                                <h4>{gss.gss_name || 'Unknown GSS'}</h4>
                                <div className="gss-stat">District: <span>{gss.district || 'N/A'}</span></div>
                                <div className="gss-stat">Capacity: <span>{gss.capacity_mw ? `${gss.capacity_mw} MW` : 'N/A'}</span></div>
                                <div className="gss-stat">Voltage: <span>{gss.evacuation_voltage_kv ? `${gss.evacuation_voltage_kv} kV` : 'N/A'}</span></div>
                                <div className="gss-stat">Coordinates: <span>[{gss.latitude?.toFixed(2)}, {gss.longitude?.toFixed(2)}]</span></div>
                            </div>
                            <button 
                                className="feasibility-btn"
                                onClick={() => setShowCapacityInput(gss)}
                                title="Run CrewAI Feasibility Analysis"
                                disabled={isAnalyzing}
                            >
                                <Zap size={14} />
                                <span>Feasibility</span>
                            </button>
                        </div>
                    ))}
                    {substations.length === 0 && (
                        <p style={{color: '#64748b', fontSize: '13px'}}>No data ingested yet. Feed the AI to populate the vault.</p>
                    )}
                </div>
            </div>

                <div className="gss-map-container">
                <MapContainer 
                    center={defaultCenter} 
                    zoom={defaultZoom} 
                    style={{ height: '100%', width: '100%' }}
                    whenCreated={(map) => { mapRef.current = map; }}
                >
                    <TileLayer
                        attribution='&copy; <a href="https://www.esri.com/">Esri</a>'
                        url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                    />
                    
                    {filteredSubstations.map((gss, idx) => {
                        if (!gss.latitude || !gss.longitude) return null;
                        const hasLine = gss.line_coordinates && Array.isArray(gss.line_coordinates) && gss.line_coordinates.length > 0;
                        return (
                            <React.Fragment key={idx}>
                                <Marker position={[gss.latitude, gss.longitude]} icon={gssIcon}>
                                    <Popup className="gss-popup">
                                        <div style={{minWidth: '150px'}}>
                                            <h3 style={{margin: '0 0 8px 0', borderBottom: '1px solid #ccc', paddingBottom: '4px'}}>{gss.gss_name}</h3>
                                            <p style={{margin: '4px 0'}}><Zap size={12} style={{marginRight: '4px', color: '#f59e0b'}}/> {gss.capacity_mw || 0} MW | {gss.evacuation_voltage_kv || 0} kV</p>
                                            {gss.line_route_details && (
                                                <p style={{margin: '4px 0', fontSize: '11px', color: '#555'}}><Server size={10} style={{marginRight: '2px'}}/> {gss.line_route_details}</p>
                                            )}
                                        </div>
                                    </Popup>
                                </Marker>
                                {hasLine && (
                                    <Polyline 
                                        positions={gss.line_coordinates} 
                                        color="#facc15" 
                                        weight={3} 
                                        dashArray="10, 10" 
                                        opacity={0.8}
                                    />
                                )}
                            </React.Fragment>
                        );
                    })}
                </MapContainer>

                {/* Capacity Input Overlay */}
                {showCapacityInput && (
                    <div className="capacity-overlay">
                        <div className="capacity-modal">
                            <div className="modal-header">
                                <h3>Connection Parameters</h3>
                                <button onClick={() => setShowCapacityInput(null)}><X size={18}/></button>
                            </div>
                            <p>Assessing connection for <strong>{showCapacityInput.gss_name}</strong></p>
                            <div className="input-group">
                                <label>Target Solar Capacity (MW)</label>
                                <input 
                                    type="number" 
                                    value={solarCapacity} 
                                    onChange={(e) => setSolarCapacity(e.target.value)}
                                />
                            </div>
                            <button className="run-btn" onClick={() => handleRunFeasibility(showCapacityInput)}>
                                Start CrewAI Analysis <ChevronRight size={16}/>
                            </button>
                        </div>
                    </div>
                )}

                {/* Analysis Report Overlay */}
                {analysisReport && (
                    <div className="report-overlay">
                        <div className="report-modal">
                            <div className="modal-header">
                                <h3><BrainCircuit size={20}/> CrewAI Feasibility Report</h3>
                                <button onClick={() => setAnalysisReport(null)}><X size={18}/></button>
                            </div>
                            <div className="report-content">
                                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                                    {analysisReport}
                                </ReactMarkdown>
                            </div>
                        </div>
                    </div>
                )}

                {/* Loading State Overlay */}
                {isAnalyzing && (
                    <div className="loading-overlay">
                        <div className="loading-card">
                            <FlaskConical size={40} className="spin-icon" color="#facc15" />
                            <h3>Agents at Work...</h3>
                            <p>Scraping CSPTCL data and assessing evacuation capacity for {solarCapacity} MW</p>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
