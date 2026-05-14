import React, { useState, useCallback, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
    MapContainer, TileLayer, Circle, Marker, Polyline,
    Popup, Polygon, useMap, FeatureGroup
} from 'react-leaflet';
import { EditControl } from 'react-leaflet-draw';
import 'leaflet-draw/dist/leaflet.draw.css';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
    Search, Zap, Wind, Sun, MapPin, AlertCircle,
    FileText, Download, Loader, ChevronRight, BrainCircuit,
    SlidersHorizontal, Layers, FileDown, FileCode,
    Maximize2, Minimize2, Filter, Target, Radar, Route, Compass, Sliders
} from 'lucide-react';
import Logo from './Logo';
import html2pdf from 'html2pdf.js';
import { adminHeaders, apiUrl, authHeaders } from './api';
import './AutoSearchAgent.css';

// Fix Leaflet default icon
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
    iconRetinaUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png',
    iconUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png',
    shadowUrl: 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png',
});

// Numbered candidate marker
function createRankedIcon(rank, score) {
    const color = score >= 70 ? '#22c55e' : score >= 50 ? '#f59e0b' : '#94a3b8';
    return L.divIcon({
        className: '',
        html: `<div style="
            background:${color};color:white;border:2px solid white;
            border-radius:50%;width:28px;height:28px;
            display:flex;align-items:center;justify-content:center;
            font-weight:700;font-size:12px;
            box-shadow:0 2px 6px rgba(0,0,0,0.35);">
            ${rank}
        </div>`,
        iconSize: [28, 28],
        iconAnchor: [14, 14],
    });
}

// Substation marker
const substationIcon = L.divIcon({
    className: '',
    html: `<div style="
        background:#f59e0b;color:white;border:2px solid white;
        border-radius:4px;width:24px;height:24px;
        display:flex;align-items:center;justify-content:center;
        font-size:13px;box-shadow:0 2px 6px rgba(0,0,0,0.35);">
        ⚡
    </div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
});

function MapFitter({ candidates, searchCenter }) {
    const map = useMap();
    React.useEffect(() => {
        if (candidates && candidates.length > 0) {
            const bounds = candidates.map(c => [c.lat, c.lon]);
            if (searchCenter?.lat) bounds.push([searchCenter.lat, searchCenter.lon]);
            map.fitBounds(bounds, { padding: [30, 30] });
        } else if (searchCenter?.lat && searchCenter?.lon) {
            map.setView([searchCenter.lat, searchCenter.lon], Math.max(6, 14 - Math.floor((searchCenter.radius_km || 50) / 20)));
        } else {
            // Default view of India
            map.setView([20.5937, 78.9629], 5);
        }
    }, [candidates, searchCenter]);
    return null;
}

const STEPS = [
    'Initialising GEE search grid…',
    'Scoring candidate sites (slope, land cover, solar/wind resource)…',
    'Checking environmental protection zones…',
    'Finding nearest substations via OSM…',
    'Estimating transmission routes…',
    'Generating AI-ranked report with Gemini…',
];

export default function AutoSearchAgent({ setActiveTab }) {
    const [stateName, setStateName] = useState('Rajasthan');
    const [districtName, setDistrictName] = useState('');
    const [projectType, setProjectType] = useState('solar');
    const [capacityMw, setCapacityMw] = useState('100');
    const [areaAcres, setAreaAcres] = useState('500');
    const [substationQuery, setSubstationQuery] = useState('');

    const [searchCenter, setSearchCenter] = useState(null);
    const [customPolygon, setCustomPolygon] = useState([]);
    
    // Weighting State
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [weights, setWeights] = useState({ slope: 30, land: 25, resource: 25, environment: 20 });
    
    // Layer Overlay State
    const [activeLayers, setActiveLayers] = useState({ slope: false, land_cover: false, solar_ghi: false });
    const [layerUrls, setLayerUrls] = useState({});

    const [loading, setLoading] = useState(false);
    const [loadingStep, setLoadingStep] = useState(0);
    const [error, setError] = useState('');
    const [report, setReport] = useState('');
    const [candidates, setCandidates] = useState([]);
    const [selectedCandidate, setSelectedCandidate] = useState(null);
    const [candidateFilter, setCandidateFilter] = useState('top5');
    const [isExpanded, setIsExpanded] = useState(false);
    const reportRef = useRef(null);

    // HITL State
    const [feedbackText, setFeedbackText] = useState("");
    const [isSubmittingFeedback, setIsSubmittingFeedback] = useState(false);
    const [feedbackSuccess, setFeedbackSuccess] = useState(false);

    const submitFeedback = async () => {
        if (!feedbackText.trim()) return;
        setIsSubmittingFeedback(true);
        setFeedbackSuccess(false);
        try {
            const resp = await fetch(apiUrl('/feedback'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...adminHeaders() },
                body: JSON.stringify({
                    context: `Auto Search for ${projectType} in ${districtName || ''} ${stateName}. Capacity: ${capacityMw}MW.`,
                    correction: feedbackText
                })
            });
            if (resp.ok) {
                setFeedbackText("");
                setFeedbackSuccess(true);
                setTimeout(() => setFeedbackSuccess(false), 3000);
            } else {
                alert("Failed to save feedback.");
            }
        } catch(e) {
            alert("Error reaching API.");
        } finally {
            setIsSubmittingFeedback(false);
        }
    };

    // Simulate step progress during the long backend call
    const simulateSteps = useCallback(() => {
        let step = 0;
        const interval = setInterval(() => {
            step++;
            setLoadingStep(prev => Math.min(prev + 1, STEPS.length - 1));
            if (step >= STEPS.length - 1) clearInterval(interval);
        }, 12000); // Each step ~12s
        return () => clearInterval(interval);
    }, []);

    const toggleLayer = async (layerId) => {
        const isActive = !activeLayers[layerId];
        setActiveLayers(prev => ({...prev, [layerId]: isActive}));
        
        if(isActive && !layerUrls[layerId]) {
            try {
                // Use a default center if we haven't searched yet, or the current center
                const targetLat = searchCenter?.lat || 20.5;
                const targetLon = searchCenter?.lon || 78.9;
                const res = await fetch(apiUrl(`/layers/${layerId}/tile-url?lat=${targetLat}&lon=${targetLon}&area_acres=100`));
                if(res.ok) {
                    const data = await res.json();
                    setLayerUrls(prev => ({...prev, [layerId]: data.tileUrl}));
                }
            } catch(e) {
                console.error("Failed to load map layer", layerId, e);
            }
        }
    };

    const handleCreatePolygon = (e) => {
        const { layerType, layer } = e;
        if (layerType === 'polygon') {
            const latlngs = layer.getLatLngs()[0].map(latlng => [latlng.lat, latlng.lng]);
            setCustomPolygon(latlngs);
        }
    };
    
    const handleDeletePolygon = () => setCustomPolygon([]);

    const handleSearch = async (e) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        setReport('');
        setCandidates([]);
        setSelectedCandidate(null);
        setLoadingStep(0);

        const cleanup = simulateSteps();

        try {
            const payload = {
                state: stateName.trim() || null,
                district: districtName.trim() || null,
                project_type: projectType,
                capacity_mw: parseFloat(capacityMw),
                area_acres: parseFloat(areaAcres),
                substation_query: substationQuery.trim() || null,
                search_polygon: customPolygon.length > 2 ? customPolygon : null,
                weights: weights
            };

            const res = await fetch(apiUrl('/auto-search'), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...authHeaders() },
                body: JSON.stringify(payload),
            });

            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.detail || 'Search failed');
            }

            const data = await res.json();
            console.log('[AutoSearch] Raw API data:', data);
            console.log('[AutoSearch] candidates sample:', data.candidates?.[0]);
            setReport(data.report);
            setCandidates(data.candidates || []);
            setSelectedCandidate(data.candidates?.[0] || null);
            setSearchCenter(data.search_center || null);
        } catch (err) {
            setError(err.message || 'An error occurred during auto-search.');
        } finally {
            cleanup();
            setLoading(false);
        }
    };

    const handleDownloadPDF = () => {
        const el = reportRef.current;
        if (!el) return;

        const originalClass = el.className;
        const originalBg = el.style.backgroundColor;
        const originalColor = el.style.color;
        const originalPadding = el.style.padding;
        
        el.className = originalClass + ' as-report-expanded';
        el.style.backgroundColor = '#ffffff';
        el.style.color = '#0f172a';
        el.style.padding = '40px';

        html2pdf().set({
            margin: [10, 10],
            filename: `auto_search_report_${Date.now()}.pdf`,
            html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', allowTaint: true },
            jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }
        }).from(el).save().then(() => {
            el.className = originalClass;
            el.style.backgroundColor = originalBg;
            el.style.color = originalColor;
            el.style.padding = originalPadding;
        });
    };

    const exportToCSV = () => {
        if(!candidates || candidates.length === 0) return;
        const headers = ['Rank', 'Lat', 'Lon', 'Score', 'Slope', 'Land_Type', 'GHI', 'Wind', 'Substation', 'Sub_Dist_km', 'Tx_Length_km'];
        const rows = candidates.map(c => [
            c.rank, c.lat, c.lon, c.score, c.slope, 
            c.land_type, c.ghi, c.wind, 
            c.substation?.name || 'N/A', 
            c.substation?.distance_km || '', 
            c.transmission?.distance_km || ''
        ]);
        const csvContent = "data:text/csv;charset=utf-8," + headers.join(",") + "\n" + rows.map(e => e.join(",")).join("\n");
        const link = document.createElement("a");
        link.href = encodeURI(csvContent);
        link.download = `auto_search_candidates_${Date.now()}.csv`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const exportToKML = () => {
        if(!candidates || candidates.length === 0) return;
        let kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Candidate Sites</name>`;
        candidates.forEach(c => {
            kml += `
    <Placemark>
      <name>Site #${c.rank}</name>
      <description>Score: ${c.score}/100, Slope: ${c.slope}, Land: ${c.land_type}</description>
      <Point>
        <coordinates>${c.lon},${c.lat},0</coordinates>
      </Point>
    </Placemark>`;
            if(c.polygon) {
                const coords = c.polygon.map(p => `${p[1]},${p[0]},0`).join(' ') + ` ${c.polygon[0][1]},${c.polygon[0][0]},0`;
                kml += `
    <Placemark>
      <name>Site #${c.rank} Boundary</name>
      <Polygon>
        <outerBoundaryIs><LinearRing><coordinates>${coords}</coordinates></LinearRing></outerBoundaryIs>
      </Polygon>
    </Placemark>`;
            }
        });
        kml += `
  </Document>
</kml>`;
        const blob = new Blob([kml], {type: 'application/vnd.google-earth.kml+xml'});
        const link = document.createElement("a");
        link.href = URL.createObjectURL(blob);
        link.download = `auto_search_candidates_${Date.now()}.kml`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    const mapCenter = searchCenter ? [searchCenter.lat, searchCenter.lon] : [20.5937, 78.9629];
    const radiusMeters = searchCenter?.radius_km ? searchCenter.radius_km * 1000 : 0;
    const visibleCandidates = (() => {
        if (!candidates.length) return [];
        if (candidateFilter === 'top5') return candidates.slice(0, 5);
        if (candidateFilter === 'grid') return candidates.filter((c) => (c.substation?.distance_km ?? Infinity) <= 10);
        if (candidateFilter === 'balanced') return [...candidates]
            .sort((a, b) => ((b.score || 0) - (a.score || 0)) + ((a.substation?.distance_km || 999) - (b.substation?.distance_km || 999)))
            .slice(0, 5);
        return candidates;
    })();
    const selectedCandidateInsight = selectedCandidate
        ? [
            { label: 'Score', value: `${selectedCandidate.score || 'NA'}/100` },
            { label: 'Land', value: selectedCandidate.land_type || 'Unknown' },
            { label: 'Grid distance', value: selectedCandidate.substation?.distance_km ? `${selectedCandidate.substation.distance_km} km` : 'Unavailable' },
            { label: 'Tx route', value: selectedCandidate.transmission?.distance_km ? `${selectedCandidate.transmission.distance_km} km` : 'Unavailable' },
        ]
        : [];
    const filterButtons = [
        { id: 'top5', label: 'Top 5' },
        { id: 'grid', label: 'Closest to GSS' },
        { id: 'balanced', label: 'Balanced picks' },
        { id: 'all', label: 'All candidates' },
    ];

    return (
        <div className="gss-engine-container">
            <div className="gss-sidebar">
                <div className="gss-header">
                    <button onClick={() => window.location.href='/'} className="back-btn"><svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg> Back to Hub</button>
                    <div style={{ margin: '1rem 0' }}>
                        <Logo width="160px" />
                    </div>
                    <div className="gss-title">
                        <h2>Land Discovery Platform</h2>
                        <p>Real-time GIS intelligence</p>
                    </div>
                </div>
                
                <div className="agent-tabs">
                    <button className="agent-tab-btn" onClick={() => {if(setActiveTab) setActiveTab('parcel')}}><MapPin size={16} /> Parcel Analysis</button>
                    <button className="agent-tab-btn active"><Search size={16} /> Auto Search</button>
                </div>
                
                <div className="sidebar-scrollable">
                    <div className="glass-card">
                        <div className="section-heading compact">
                            <div>
                                <span className="section-step">Step 1</span>
                                <h3><Search size={18} /> Define search</h3>
                            </div>
                            <span className="section-note">Set market, technology, and search footprint</span>
                        </div>
                        <div className="quick-insights-grid report-summary-grid">
                            <div className="quick-insight-card tone-neutral">
                                <span className="quick-insight-label">State</span>
                                <strong>{stateName || 'Select a state'}</strong>
                            </div>
                            <div className="quick-insight-card tone-neutral">
                                <span className="quick-insight-label">Technology</span>
                                <strong>{projectType}</strong>
                            </div>
                            <div className="quick-insight-card tone-neutral">
                                <span className="quick-insight-label">Capacity</span>
                                <strong>{capacityMw} MW</strong>
                            </div>
                            <div className="quick-insight-card tone-neutral">
                                <span className="quick-insight-label">Target area</span>
                                <strong>{areaAcres} acres</strong>
                            </div>
                        </div>
                        <form onSubmit={handleSearch} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <div className="input-group">
                                <label className="label-wrap">Region</label>
                                <div style={{display: 'flex', gap: '0.5rem'}}>
                                    <input className="input-field" placeholder="State" value={stateName} onChange={e => setStateName(e.target.value)} required={customPolygon.length === 0} disabled={customPolygon.length > 0} />
                                    <input className="input-field" placeholder="District" value={districtName} onChange={e => setDistrictName(e.target.value)} disabled={customPolygon.length > 0} />
                                </div>
                            </div>
                            <div className="input-group">
                                <label className="label-wrap">Project Type</label>
                                <select className="input-field" value={projectType} onChange={e => setProjectType(e.target.value)}>
                                    <option value="solar">Solar</option>
                                    <option value="wind">Wind</option>
                                    <option value="both">Both</option>
                                </select>
                            </div>
                            <div style={{display: 'flex', gap: '0.5rem'}}>
                                <div className="input-group">
                                    <label className="label-wrap">Capacity (MW)</label>
                                    <input className="input-field" type="number" min="1" value={capacityMw} onChange={e => setCapacityMw(e.target.value)} required />
                                </div>
                                <div className="input-group">
                                    <label className="label-wrap">Area (acres)</label>
                                    <input className="input-field" type="number" min="1" value={areaAcres} onChange={e => setAreaAcres(e.target.value)} required />
                                </div>
                            </div>
                            <div className="input-group">
                                <label className="label-wrap">Preferred substation or corridor</label>
                                <input className="input-field" placeholder="Optional substation, city, or corridor keyword" value={substationQuery} onChange={e => setSubstationQuery(e.target.value)} />
                            </div>
                            <div className="glass-card nested-card">
                                <div className="section-heading compact">
                                    <div>
                                        <span className="section-step">Step 2</span>
                                        <h3><SlidersHorizontal size={18} /> Tune ranking</h3>
                                    </div>
                                    <span className="section-note">Adjust what the model should prioritize</span>
                                </div>
                                <div className="as-advanced-panel">
                                    {Object.entries(weights).map(([key, value]) => (
                                        <div key={key} className="weight-slider-row">
                                            <label>
                                                <span>{key}</span>
                                                <strong>{value}</strong>
                                            </label>
                                            <input
                                                type="range"
                                                min="0"
                                                max="100"
                                                value={value}
                                                onChange={(e) => setWeights((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                                            />
                                        </div>
                                    ))}
                                </div>
                            </div>
                            <button className="btn-primary" type="submit" disabled={loading}>
                                {loading ? <><div className="loader"></div> Searching…</> : <><Search size={16} /> Run Auto Search</>}
                            </button>
                        </form>
                    </div>

                    {candidates.length > 0 && (
                        <div className="glass-card">
                            <div className="section-heading compact">
                                <div>
                                    <span className="section-step">Step 3</span>
                                    <h3><Target size={18} /> Ranked candidates</h3>
                                </div>
                                <span className="section-note">Filter by strategy and inspect the strongest options</span>
                            </div>
                            <div className="candidate-filter-row">
                                {filterButtons.map((button) => (
                                    <button
                                        key={button.id}
                                        type="button"
                                        className={`filter-chip ${candidateFilter === button.id ? 'active' : ''}`}
                                        onClick={() => setCandidateFilter(button.id)}
                                    >
                                        <Filter size={12} /> {button.label}
                                    </button>
                                ))}
                            </div>
                            <div className="candidate-list">
                                {visibleCandidates.map(c => (
                                    <div key={c.rank} className={`candidate-row ${selectedCandidate?.rank === c.rank ? 'selected' : ''}`} onClick={() => setSelectedCandidate(c)}>
                                        <div className="candidate-rank-badge" style={{ background: c.score >= 70 ? '#10b981' : '#f59e0b' }}>#{c.rank}</div>
                                        <div className="candidate-info">
                                            <span className="candidate-coords">{Number(c.lat).toFixed(3)}, {Number(c.lon).toFixed(3)}</span>
                                            <span className="candidate-meta">{c.land_type || 'Unknown land'} • {c.substation?.distance_km ? `${c.substation.distance_km} km to GSS` : 'GSS unknown'}</span>
                                        </div>
                                        <div className="candidate-score">{c.score}<span>/100</span></div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {selectedCandidate && (
                        <div className="glass-card selected-candidate-panel">
                            <div className="section-heading compact">
                                <div>
                                    <span className="section-step">Focus</span>
                                    <h3><Radar size={18} /> Site #{selectedCandidate.rank}</h3>
                                </div>
                                <span className="section-note">Quick read on why this site surfaced</span>
                            </div>
                            <div className="quick-insights-grid">
                                {selectedCandidateInsight.map((item) => (
                                    <div key={item.label} className="quick-insight-card tone-neutral">
                                        <span className="quick-insight-label">{item.label}</span>
                                        <strong>{item.value}</strong>
                                    </div>
                                ))}
                            </div>
                            <div className="selected-candidate-callout">
                                <div><Sun size={14} /> Resource signal: {selectedCandidate.ghi || 'NA'} GHI</div>
                                <div><Wind size={14} /> Wind signal: {selectedCandidate.wind || 'NA'}</div>
                                <div><Route size={14} /> Route complexity: {selectedCandidate.transmission?.distance_km ? `${selectedCandidate.transmission.distance_km} km estimated line` : 'Awaiting transmission estimate'}</div>
                            </div>
                        </div>
                    )}
                    
                    {(report || loading) && (
                        <div className="glass-card">
                           {loading && (
                                <div style={{textAlign: 'center', color: '#38bdf8'}}>
                                    <div className="loader" style={{ margin: '0 auto 10px', borderColor: '#0284c7', borderTopColor: '#38bdf8' }}></div>
                                    <p>Scanning Region...</p>
                                </div>
                           )}
                           {report && !loading && (
                               <div>
                                 <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                   <h3 style={{ color: '#38bdf8', margin: 0 }}>Report</h3>
                                   <div style={{ display: 'flex', gap: '0.5rem' }}>
                                       <button onClick={() => setIsExpanded(!isExpanded)} className="btn-secondary" style={{ padding: '0.4rem' }}>
                                           {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                                       </button>
                                       <button onClick={handleDownloadPDF} className="btn-primary" style={{ width: 'auto', padding: '0.4rem', fontSize: '0.8rem' }}><Download size={14} /></button>
                                   </div>
                                 </div>
                                 <div className="markdown-body" ref={reportRef}>
                                     <ReactMarkdown remarkPlugins={[remarkGfm]}>{report}</ReactMarkdown>
                                 </div>
                               </div>
                           )}
                        </div>
                    )}
                </div>
            </div>

            <div className="gss-map-container">
                <div className="map-status-bar">
                    <div className="map-status-pill"><MapPin size={14} /> {stateName || 'State pending'}</div>
                    <div className="map-status-pill"><Target size={14} /> {candidates.length} candidates</div>
                    <div className="map-status-pill"><Zap size={14} /> {capacityMw} MW</div>
                    <div className="map-status-pill"><Layers size={14} /> {Object.values(activeLayers).filter(Boolean).length} overlays</div>
                </div>
                <MapContainer center={mapCenter} zoom={8} style={{ height: '100%', width: '100%' }}>
                    <TileLayer url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}" maxZoom={20} attribution="Esri Satellite" />
                    <MapFitter candidates={candidates} searchCenter={searchCenter} />
                    <FeatureGroup>
                        <EditControl position="topright" onCreated={handleCreatePolygon} onDeleted={handleDeletePolygon} draw={{ rectangle: false, circle: false, circlemarker: false, marker: false, polyline: false }} />
                    </FeatureGroup>
                    {searchCenter && radiusMeters > 0 && <Circle center={mapCenter} radius={radiusMeters} pathOptions={{ color: '#38bdf8', fillColor: '#38bdf8', fillOpacity: 0.1, dashArray: '6,4' }} />}
                    {candidates.map(c => (
                        <React.Fragment key={c.rank}>
                            {c.transmission?.waypoints?.length > 1 && <Polyline positions={c.transmission.waypoints} pathOptions={{ color: selectedCandidate?.rank === c.rank ? '#38bdf8' : '#94a3b8', weight: 2, dashArray: '5,5', opacity: 0.8 }} />}
                            {c.substation?.lat && <Marker position={[c.substation.lat, c.substation.lon]} icon={substationIcon}><Popup>⚡ {c.substation.name}</Popup></Marker>}
                            {c.polygon && (
                                <Polygon positions={c.polygon} eventHandlers={{ click: () => setSelectedCandidate(c) }} pathOptions={{
                                    color: selectedCandidate?.rank === c.rank ? '#38bdf8' : (c.score >= 70 ? '#10b981' : '#f59e0b'),
                                    fillOpacity: 0.3, weight: 2
                                }}><Popup><strong>Site #{c.rank}</strong></Popup></Polygon>
                            )}
                            <Marker position={[c.lat, c.lon]} icon={createRankedIcon(c.rank, c.score)} eventHandlers={{ click: () => setSelectedCandidate(c) }} interactive={false} />
                        </React.Fragment>
                    ))}
                </MapContainer>
            </div>

            {/* Full-Screen Report Overlay */}
            {isExpanded && report && (
              <div className="as-report-expanded">
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '1.5rem', position: 'sticky', top: 0, zIndex: 10, background: 'rgba(15, 23, 42, 0.98)', padding: '0.5rem 0' }}>
                  <button onClick={() => setIsExpanded(false)} className="btn-secondary" style={{ padding: '0.6rem 1rem' }}>
                    <Minimize2 size={16} /> Close Full Report
                  </button>
                </div>
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{report}</ReactMarkdown>
              </div>
            )}
        </div>
    );
}
