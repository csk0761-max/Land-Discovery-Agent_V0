import React, { useState, useEffect, useRef, useCallback } from 'react';
import { kml } from '@tmcw/togeojson';
import { DOMParser } from '@xmldom/xmldom';
import JSZip from 'jszip';
import { MapContainer, TileLayer, FeatureGroup, Polyline, CircleMarker, Popup, useMap, useMapEvents } from 'react-leaflet';
import { EditControl } from 'react-leaflet-draw';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'leaflet-draw/dist/leaflet.draw.css';
import { MapPin, Maximize, Compass, Search, AlertCircle, FileText, Minimize2, Maximize2, Download, Zap, Loader, Shield, Layers, Map as MapIcon, FileWarning, MessageSquarePlus, Radar } from 'lucide-react';
import html2pdf from 'html2pdf.js';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import LayerControlPanel from './LayerControlPanel';
import AutoSearchAgent from './AutoSearchAgent';
import LandDiscoveryReportPanel from './land-discovery/LandDiscoveryReportPanel';
import OwnershipDetailsModal from './land-discovery/OwnershipDetailsModal';
import { adminHeaders, apiUrl, authHeaders } from './api';
import './LandDiscoveryAgent.css';
import Logo from './Logo';

// Mapbox configuration moved inside component to ensure environment variables are ready

function LandDiscoveryAgent() {


  const navigate = useNavigate();
  const [lat, setLat] = useState('27.0238');
  const [lon, setLon] = useState('71.9213');
  const [coordInput, setCoordInput] = useState('27.0238, 71.9213');
  const [inputType, setInputType] = useState('manual'); // 'manual' or 'kml'
  const [substationMode, setSubstationMode] = useState('auto'); // 'auto' | 'manual'
  const [manualGss, setManualGss] = useState('');
  const [manualGssDistance, setManualGssDistance] = useState(null);
  const [nearbyGss, setNearbyGss] = useState([]);
  const [selectedGss, setSelectedGss] = useState('');
  const [isFetchingGss, setIsFetchingGss] = useState(false);
  const [propertyInfo, setPropertyInfo] = useState(null);
  const [isFetchingLoc, setIsFetchingLoc] = useState(false);
  const [revenueMapActive, setRevenueMapActive] = useState(false);
  const [wmsConfig, setWmsConfig] = useState(null);
  const [plotInfo, setPlotInfo] = useState(null);
  const [area, setArea] = useState('600.0');
  const [polygonCoords, setPolygonCoords] = useState(null);
  const [kmlGeoJSON, setKmlGeoJSON] = useState(null);
  const [uploadedFileName, setUploadedFileName] = useState('');
  const [uploadedSurveyNumbers, setUploadedSurveyNumbers] = useState([]);
  const [manualSurveyNumbersString, setManualSurveyNumbersString] = useState('');
  const [ownershipDetails, setOwnershipDetails] = useState(null);
  const [isOwnershipModalOpen, setIsOwnershipModalOpen] = useState(false);

  const [ownershipError, setOwnershipError] = useState('');
  const [isFetchingOwnership, setIsFetchingOwnership] = useState(false);

  const [customPrompt, setCustomPrompt] = useState('');
  const [activeTab, setActiveTab] = useState('parcel');

  
  // Data Moat State
  const [intelTargetGss, setIntelTargetGss] = useState('');
  const [intelText, setIntelText] = useState('');
  const [intelStatus, setIntelStatus] = useState(null);
  const [isSubmittingIntel, setIsSubmittingIntel] = useState(false);
  
  // Layout Management State
  const [leftWidth, setLeftWidth] = useState(360);
  const [rightWidth, setRightWidth] = useState(420);
  const [isLeftMinimized, setIsLeftMinimized] = useState(false);
  const [isRightMinimized, setIsRightMinimized] = useState(false);
  const [isResizingLeft, setIsResizingLeft] = useState(false);
  const [isResizingRight, setIsResizingRight] = useState(false);
  const [is3D, setIs3D] = useState(true);

  // Mapbox Refs - Removed for Leaflet

  const handleMouseMove = useCallback((e) => {
    if (isResizingLeft) {
      const newWidth = e.clientX;
      if (newWidth > 100 && newWidth < 700) {
        setLeftWidth(newWidth);
        if (newWidth < 120 && !isLeftMinimized) setIsLeftMinimized(true);
        if (newWidth >= 120 && isLeftMinimized) setIsLeftMinimized(false);
      }
    } else if (isResizingRight) {
      const newWidth = window.innerWidth - e.clientX;
      if (newWidth > 100 && newWidth < 800) {
        setRightWidth(newWidth);
        if (newWidth < 120 && !isRightMinimized) setIsRightMinimized(true);
        if (newWidth >= 120 && isRightMinimized) setIsRightMinimized(false);
      }
    }
  }, [isResizingLeft, isResizingRight, isLeftMinimized, isRightMinimized]);

  const handleMouseUp = useCallback(() => {
    setIsResizingLeft(false);
    setIsResizingRight(false);
    document.body.style.cursor = 'default';
  }, []);

  useEffect(() => {
    if (isResizingLeft || isResizingRight) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    } else {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    }
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizingLeft, isResizingRight, handleMouseMove, handleMouseUp]);

  // Mobile responsiveness: expand sidebars automatically on small screens
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth <= 820) {
        setIsLeftMinimized(false);
        setIsRightMinimized(false);
      }
    };
    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const normalizeSurveyNumbers = (values) => {
    const seen = new Set();
    return values
      .map((value) => String(value || '').trim())
      .filter((value) => {
        if (!value) return false;
        const key = value.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  };

  const normalizeLookupName = (value) =>
    String(value || '')
      .toLowerCase()
      .replace(/district/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();



  const extractSurveyNumbersFromText = (text) => {
    const source = String(text || '');
    const matches = source.match(/\b\d{1,6}(?:[/-]\d{1,6})?[A-Za-z]?\b/g) || [];
    return normalizeSurveyNumbers(matches).slice(0, 100);
  };

  const extractSurveyNumbersFromFeatures = (features = []) => {
    const collected = [];
    features.forEach((feature) => {
      const properties = feature?.properties || {};
      Object.entries(properties).forEach(([key, value]) => {
        if (value === null || value === undefined) return;
        const serialized = typeof value === 'string' || typeof value === 'number'
          ? String(value)
          : JSON.stringify(value);
        const keyHint = /survey|khasra|plot|gut|gat|sy|survey_no|survey number/i.test(key);
        const extracted = extractSurveyNumbersFromText(serialized);
        if (keyHint || key === 'name' || key === 'description') {
          collected.push(...extracted);
        }
      });
    });
    return normalizeSurveyNumbers(collected);
  };

  const processKmlText = (text) => {
    try {
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(text, "text/xml");
      const converted = kml(xmlDoc);

      if (converted.features && converted.features.length > 0) {
        const polygonFeature = converted.features.find((feature) => {
          const geometryType = feature?.geometry?.type;
          return geometryType === 'Polygon' || geometryType === 'MultiPolygon';
        });
        const surveyNumbers = extractSurveyNumbersFromFeatures(converted.features);

        if (polygonFeature) {
          const rawCoords = polygonFeature.geometry.type === 'Polygon'
            ? polygonFeature.geometry.coordinates[0]
            : polygonFeature.geometry.coordinates[0][0];
          const formattedCoords = rawCoords.map(c => [c[1], c[0]]);
          return {
            polygonCoords: formattedCoords,
            surveyNumbers,
            fullGeoJSON: converted,
          };
        } else {
          alert("Uploaded file does not contain a standard valid Polygon shape.");
        }
      } else {
        alert("No features found in the uploaded file.");
      }
    } catch (err) {
      alert("Failed to parse file.");
      console.error(err);
    }

    return null;
  };



  const requestOwnershipDetails = async (coords, surveyNumbers = [], stateOverride = null) => {
    if (!coords || coords.length < 3) return;

    setIsFetchingOwnership(true);
    setOwnershipError('');
    setOwnershipDetails(null);

    try {
      const anchorPoint = coords[0];
      const response = await fetch(apiUrl('/revenue/polygon-ownership'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify({
          lat: anchorPoint[0],
          lon: anchorPoint[1],
          polygon: coords,
          area_acres: Number.parseFloat(area) || null,
          state: stateOverride || propertyInfo?.state || 'Rajasthan',
          survey_numbers: surveyNumbers,
        }),
      });

      if (!response.ok) {
        throw new Error('Ownership lookup failed for the uploaded boundary.');
      }

      const data = await response.json();
      setOwnershipDetails(data);
    } catch (err) {
      console.error(err);
      setOwnershipError(err.message || 'Ownership lookup failed.');
    } finally {
      setIsFetchingOwnership(false);
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const fileName = file.name.toLowerCase();
    setUploadedFileName(file.name);
    setUploadedSurveyNumbers([]);
    setKmlGeoJSON(null);
    setOwnershipDetails(null);
    setOwnershipError('');
    setCgAdminOptions(null);
    setCgAdminSelection({
      district_code: '',
      tehsil_code: '',
      ri_code: '',
      village_code: '',
    });
    setCgSearchTerms({
      tehsil: '',
      ri: '',
      village: '',
    });

    if (fileName.endsWith('.kmz')) {
      try {
        const jszip = new JSZip();
        const zip = await jszip.loadAsync(file);

        // Find the main .kml file inside the .kmz archive (usually doc.kml)
        const kmlFile = Object.values(zip.files).find(f => f.name.toLowerCase().endsWith('.kml'));

        if (kmlFile) {
          const kmlText = await kmlFile.async('text');
          const parsed = processKmlText(kmlText);
          if (parsed) {
            setKmlGeoJSON(parsed.fullGeoJSON);
            setPolygonCoords(parsed.polygonCoords);
            setUploadedSurveyNumbers(parsed.surveyNumbers);
            const [firstLat, firstLon] = parsed.polygonCoords[0];
            setLat(String(firstLat));
            setLon(String(firstLon));
            setCoordInput(`${firstLat}, ${firstLon}`);
            const locationData = await updateLocationCard(firstLat, firstLon);
            requestOwnershipDetails(parsed.polygonCoords, parsed.surveyNumbers, locationData?.state || null);
          }
        } else {
          alert("No .kml file found inside the .kmz archive.");
        }
      } catch (err) {
        alert("Failed to extract KMZ archive.");
        console.error(err);
      }
    } else {
      // Handle standard .kml
      const reader = new FileReader();
      reader.onload = (event) => {
        (async () => {
          const parsed = processKmlText(event.target.result);
          if (parsed) {
            setKmlGeoJSON(parsed.fullGeoJSON);
            setPolygonCoords(parsed.polygonCoords);
            setUploadedSurveyNumbers(parsed.surveyNumbers);
            const [firstLat, firstLon] = parsed.polygonCoords[0];
            setLat(String(firstLat));
            setLon(String(firstLon));
            setCoordInput(`${firstLat}, ${firstLon}`);
            const locationData = await updateLocationCard(firstLat, firstLon);
            requestOwnershipDetails(parsed.polygonCoords, parsed.surveyNumbers, locationData?.state || null);
          }
        })();
      };
      reader.readAsText(file);
    }
  };


  const reportRef = useRef(null);

  const handleDownloadPDF = () => {
    const el = reportRef.current;
    if (!el) {
      alert('Report not ready yet. Please wait for the analysis to complete.');
      return;
    }
    
    const originalClass = el.className;
    const originalBg = el.style.backgroundColor;
    const originalColor = el.style.color;
    const originalPadding = el.style.padding;
    
    el.className = originalClass + ' ld-report-expanded';
    el.style.backgroundColor = '#ffffff';
    el.style.color = '#0f172a';
    el.style.padding = '40px';

    const opt = {
      margin: [0.5, 0.5, 0.5, 0.5],
      filename: `Land_Discovery_Report_${lat}_${lon}.pdf`,
      image: { type: 'jpeg', quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: '#ffffff', allowTaint: true },
      jsPDF: { unit: 'in', format: 'letter', orientation: 'portrait' }
    };
    
    html2pdf().set(opt).from(el).save().then(() => {
      el.className = originalClass;
      el.style.backgroundColor = originalBg;
      el.style.color = originalColor;
      el.style.padding = originalPadding;
    });
  };

  const [mapExpanded, setMapExpanded] = useState(true);
  const [reportExpanded, setReportExpanded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState('');
  const [error, setError] = useState('');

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
          context: `Coordinates: ${lat}, ${lon}. Area: ${area} acres. Custom Prompt: ${customPrompt}`,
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

  const submitIntelligence = async () => {
    if (!intelTargetGss.trim() || !intelText.trim()) return;
    setIsSubmittingIntel(true);
    setIntelStatus(null);
    try {
      const resp = await fetch(apiUrl('/upload-intelligence'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        body: JSON.stringify({
          substation_name: intelTargetGss,
          intelligence_text: intelText
        })
      });
      if (resp.ok) {
        setIntelText("");
        setIntelTargetGss("");
        setIntelStatus("success");
        setTimeout(() => setIntelStatus(null), 3500);
      } else {
        setIntelStatus("error");
      }
    } catch(e) {
      setIntelStatus("error");
    } finally {
      setIsSubmittingIntel(false);
    }
  };


  // Layer control state
  const [activeTileLayers, setActiveTileLayers] = useState([]);
  const [reportLayers, setReportLayers] = useState([]);
  const [layerThumbnails, setLayerThumbnails] = useState({});

  const handleLayersChange = useCallback((activeLayers, selectedReportLayers, thumbnails) => {
    setActiveTileLayers(activeLayers);
    setReportLayers(selectedReportLayers);
    setLayerThumbnails(thumbnails || {});
  }, []);


  const handleCoordChange = (e) => {
    const val = e.target.value;
    setCoordInput(val);
    if(val.includes(',')) {
      const parts = val.split(',');
      if(parts.length === 2 && !isNaN(parseFloat(parts[0])) && !isNaN(parseFloat(parts[1]))) {
        const newLat = parts[0].trim();
        const newLon = parts[1].trim();
        setLat(newLat);
        setLon(newLon);
        setNearbyGss([]);
        setSelectedGss('');
        setManualGss('');
        setManualGssDistance(null);
        setPropertyInfo(null);
        updateLocationCard(newLat, newLon);
        // Auto-trigger GSS scan whenever valid coordinates are entered
        fetchNearbyGss(newLat, newLon);
      }
    }
  };

  const haversineDist = (lat1, lon1, lat2, lon2) => {
    const R = 6371; // km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
              Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
              Math.sin(dLon/2) * Math.sin(dLon/2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
    return R * c;
  };

  const handleManualGssChange = (e) => {
    const val = e.target.value;
    setManualGss(val);
    if(val.includes(',')) {
      const parts = val.split(',');
      if(parts.length === 2 && !isNaN(parseFloat(parts[0])) && !isNaN(parseFloat(parts[1]))) {
        const d = haversineDist(parseFloat(lat), parseFloat(lon), parseFloat(parts[0]), parseFloat(parts[1]));
        setManualGssDistance(d.toFixed(2));
      } else {
        setManualGssDistance(null);
      }
    } else {
      setManualGssDistance(null);
    }
  };

  const fetchNearbyGss = async (latOverride, lonOverride) => {
    // Guard: when called from onClick, the first arg is a click Event — ignore it
    const useLat = (typeof latOverride === 'string' || typeof latOverride === 'number') ? latOverride : lat;
    const useLon = (typeof lonOverride === 'string' || typeof lonOverride === 'number') ? lonOverride : lon;
    if(!useLat || !useLon) return;
    setIsFetchingGss(true);
    setNearbyGss([]);
    setSelectedGss('');
    try {
      const res = await fetch(apiUrl(`/find-substations?lat=${useLat}&lon=${useLon}&radius_m=20000`), {
        headers: authHeaders(),
      });
      if(res.ok) {
        const data = await res.json();
        setNearbyGss(data);
        if(data && data.length > 0) {
          setSelectedGss(data[0].name);
        } else {
          setSelectedGss('none_found');
          console.warn('GSS Scan: No substations found within 50km.');
        }
      } else {
        const errText = await res.text();
        console.error('GSS Scan failed:', res.status, errText);
      }
    } catch(err) {
      console.error('GSS Scan network error:', err);
    } finally {
      setIsFetchingGss(false);
    }
  };

  const fetchWmsConfig = async (stateName) => {
    try {
      const res = await fetch(apiUrl(`/revenue/wms-config?state=${stateName}`));
      if (res.ok) {
        const data = await res.json();
        setWmsConfig(data);
      }
    } catch (e) {
      console.error("WMS config fetch error:", e);
    }
  };

  const handleMapClick = async (clickedLat, clickedLon) => {
    if (!revenueMapActive) return;
    setPlotInfo({ loading: true });
    try {
      const stateName = propertyInfo?.state || 'Rajasthan';
      const res = await fetch(apiUrl(`/revenue/plot-info?lat=${clickedLat}&lon=${clickedLon}&state=${stateName}`));
      if (res.ok) {
        const data = await res.json();
        setPlotInfo(data);
      }
    } catch (e) {
      console.error("Plot info fetch error:", e);
      setPlotInfo({ error: "System Busy" });
    }
  };

  const revenueWarning = plotInfo?.warning || wmsConfig?.warning || null;

  // Helper to fetch just location details for the sidebar card
  const updateLocationCard = async (l, lo) => {
    try {
        const res = await fetch(apiUrl(`/location-details?lat=${l}&lon=${lo}`));
        if(res.ok) {
            const data = await res.json();
            setPropertyInfo(data);
            return data;
        }
    } catch(e) {}
    return null;
  };

  const fetchPropertyInfo = async () => {
    if(!lat || !lon) return;
    setIsFetchingLoc(true);
    try {
      const res = await fetch(apiUrl(`/find-substations?lat=${lat}&lon=${lon}&radius_m=1`)); // Quick hack to get location? No, let's use a dedicated endpoint or wait.
      // Actually, let's just use the existing GSS fetch to trigger location inside its logic or add a small one.
      // Best: Just trigger whenever lat/lon stops changing.
      const resLoc = await fetch(`http://localhost:1234/NOT_REAL`); // We'll just update logic below.
    } catch(e) {} finally { setIsFetchingLoc(false); }
  };

  const getPortalInfo = (stateName) => {
    const portals = {
        'Rajasthan': { name: 'E-Dharti / Apna Khata', url: 'https://apnakhata.rajasthan.gov.in/' },
        'Gujarat': { name: 'AnyROR Gujarat', url: 'https://anyror.gujarat.gov.in/' },
        'Maharashtra': { name: 'Mahabhulekh', url: 'https://bhulekh.mahabhulekh.maharashtra.gov.in/' },
        'Madhya Pradesh': { name: 'Bhulekh MP', url: 'https://mpbhulekh.gov.in/' },
        'Andhra Pradesh': { name: 'Meebhoomi', url: 'http://meebhoomi.ap.gov.in/' },
        'Karnataka': { name: 'Bhoomi RTC', url: 'https://landrecords.karnataka.gov.in/' }
    };
    return portals[stateName] || { name: 'Bhu-Naksha (All India)', url: 'https://bhunaksha.gov.in/' };
  };

  const getSelectedGssPos = () => {
    if (substationMode === 'auto' && selectedGss) {
      const gss = nearbyGss.find(g => g.name === selectedGss);
      if (gss) return [gss.lat, gss.lon];
    } else if (substationMode === 'manual' && manualGss.includes(',')) {
      const parts = manualGss.split(',');
      if (parts.length === 2 && !isNaN(parseFloat(parts[0])) && !isNaN(parseFloat(parts[1]))) {
        return [parseFloat(parts[0].trim()), parseFloat(parts[1].trim())];
      }
    }
    return null;
  };
  const selectedGssPos = getSelectedGssPos();

  // Removed Mapbox useEffect hooks. Leaflet uses declarative components.
  
  // Custom component to handle Leaflet map events
  const MapEvents = () => {
    const map = useMap();
    
    useEffect(() => {
      const targetLon = parseFloat(lon);
      const targetLat = parseFloat(lat);
      if (!isNaN(targetLon) && !isNaN(targetLat)) {
        map.flyTo([targetLat, targetLon], 15);
      }
    }, [lat, lon, map]);

    useMapEvents({
      click(e) {
        if (revenueMapActive) {
          handleMapClick(e.latlng.lat, e.latlng.lng);
        }
      },
    });
    return null;
  };



  // Handle case where Analyze is clicked before auto-fetch completes
  const ensureGssFetched = async () => {
    if (substationMode === 'auto' && nearbyGss.length === 0 && !isFetchingGss) {
      console.log("Analyze clicked but no GSS info - forcing fetch...");
      await fetchNearbyGss(lat, lon);
    }
  };

  const handleAnalyze = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    setLoading(true);
    setError('');

    try {
      await ensureGssFetched();
      const payload = {
        area_acres: parseFloat(area),
      };

      if (inputType === 'manual') {
        payload.lat = parseFloat(lat);
        payload.lon = parseFloat(lon);
      } else {
        // for KML, use the first coordinate of the polygon as the center approximation for Geocoding tools
        if (polygonCoords && polygonCoords.length > 0) {
          payload.lat = polygonCoords[0][0];
          payload.lon = polygonCoords[0][1];
        } else {
          throw new Error("Please upload a valid KML file with a polygon before analyzing.");
        }
      }

      if (customPrompt.trim().length > 0) {
        payload.custom_prompt = customPrompt.trim();
      }

      if (polygonCoords && polygonCoords.length > 2) {
        payload.polygon = polygonCoords;
      }

      if (substationMode === 'auto' && selectedGss) {
        const gssObj = nearbyGss.find(g => g.name === selectedGss);
        if(gssObj) payload.gss_info = `${gssObj.name} (Distance: ${gssObj.distance_km} km)`;
      } else if (substationMode === 'manual' && manualGssDistance) {
        payload.gss_info = `Manual Coordinate [${manualGss}] (Distance: ${manualGssDistance} km)`;
      }

      // Pass selected report layers and their thumbnail URLs to the agent
      if (reportLayers.length > 0) {
        payload.selected_layers = reportLayers;
      }
      if (Object.keys(layerThumbnails).length > 0) {
        payload.layer_thumbnails = layerThumbnails;
      }

      const response = await fetch(apiUrl('/analyze'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...authHeaders(),
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        let detail = 'Analysis failed. Please check your API connection.';
        try {
          const errorData = await response.json();
          if (errorData?.detail) detail = errorData.detail;
        } catch (_) {
          // Keep the generic fallback when the server does not return JSON.
        }
        throw new Error(detail);
      }

      const data = await response.json();
      setReport(data.report);
      setMapExpanded(false);
    } catch (err) {
      setError(err.message || 'An error occurred during analysis.');
    } finally {
      setLoading(false);
    }
  };


  const selectedGssDistance = (substationMode === 'auto' && selectedGss && selectedGss !== 'none_found') ? nearbyGss.find(g => g.name === selectedGss)?.distance_km : manualGssDistance;
  const selectedGssLabel = isFetchingGss ? 'Scanning...' : (substationMode === 'auto' ? (nearbyGss.length === 0 ? 'No substation found within 50km' : (selectedGss || 'Awaiting scan')) : (manualGss ? 'Manual GSS coordinates' : 'Not provided'));
  const portalInfo = getPortalInfo(propertyInfo?.state || 'Rajasthan');


  const formatSummaryNumber = (value) => {
    if (value === null || value === undefined || value === '') return 'Unavailable';
    const parsed = Number(value);
    return Number.isNaN(parsed) ? String(value) : parsed.toFixed(2);
  };

  return (
    <>
    {activeTab === 'parcel' ? (
      <div className="gss-engine-container">
        <div className={`gss-sidebar ${isLeftMinimized ? 'minimized' : ''}`} style={{ width: isLeftMinimized ? '50px' : leftWidth + 'px', minWidth: isLeftMinimized ? '50px' : ' unset' }}>
          <div className="sidebar-inner" style={{ opacity: isLeftMinimized ? 0 : 1, pointerEvents: isLeftMinimized ? 'none' : 'auto', minWidth: isLeftMinimized ? '0' : '340px' }}>
          <div className="gss-header">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <button onClick={() => navigate('/')} className="back-btn"><ArrowLeft size={16} /> Hub</button>
              <button onClick={() => setIsLeftMinimized(!isLeftMinimized)} className="minimize-toggle-btn" title={isLeftMinimized ? "Expand" : "Minimize"}>
                {isLeftMinimized ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
              </button>
            </div>
            {!isLeftMinimized && (
              <div style={{ margin: '0.25rem 0' }}>
                <Logo width="140px" />
              </div>
            )}
            {!isLeftMinimized && (
              <div className="gss-title">
                <h2>Land Discovery</h2>
                <p>GIS Intelligence</p>
              </div>
            )}
          </div>
          
          <div className="agent-tabs">
            <button className={`agent-tab-btn ${activeTab === 'parcel' ? 'active' : ''}`} onClick={() => setActiveTab('parcel')}><MapPin size={16} /> Parcel</button>
            <button className={`agent-tab-btn ${activeTab === 'auto_search' ? 'active' : ''}`} onClick={() => setActiveTab('auto_search')}><Search size={16} /> Auto</button>
          </div>

          <div className="sidebar-scrollable">
            <div className="glass-card insight-strip-card">
              <div className="section-heading">
                <div>
                  <span className="section-step">Step 1</span>
                  <h3><Compass size={18} /> Define site</h3>
                </div>
                <span className="section-note">Input parcel geometry and anchor coordinates</span>
              </div>



              <form onSubmit={handleAnalyze} className="analysis-form">
                <div className="input-toggle-pill">
                  <label className={`toggle-choice ${inputType === 'manual' ? 'active' : ''}`}>
                    <input type="radio" name="inputType" value="manual" checked={inputType === 'manual'} onChange={(e) => setInputType(e.target.value)} />
                    Manual coordinates
                  </label>
                  <label className={`toggle-choice ${inputType === 'kml' ? 'active' : ''}`}>
                    <input type="radio" name="inputType" value="kml" checked={inputType === 'kml'} onChange={(e) => setInputType(e.target.value)} />
                    Upload KML/KMZ
                  </label>
                </div>

                {inputType === 'manual' ? (
                  <div className="input-group">
                    <label className="label-wrap"><MapPin size={16} /> Coordinates (Lat, Lon)</label>
                    <input type="text" className="input-field" placeholder="e.g. 27.0238, 71.9213" value={coordInput} onChange={handleCoordChange} required />
                  </div>
                ) : (
                  <div className="upload-dropzone">
                    <label>Upload boundary (.KML / .KMZ)</label>
                    <input type="file" accept=".kml,.kmz" onChange={handleFileUpload} />
                    <span>{polygonCoords?.length ? `${polygonCoords.length} boundary points loaded` : 'The first polygon in the file becomes the active parcel boundary.'}</span>
                    {uploadedFileName && (
                      <div className="upload-meta-row">
                        <span>{uploadedFileName}</span>
                        <span>{uploadedSurveyNumbers.length ? `${uploadedSurveyNumbers.length} survey numbers detected` : 'No explicit survey numbers found in file metadata'}</span>
                      </div>
                    )}
                    {polygonCoords?.length > 2 && (
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={isFetchingOwnership}
                      >
                        {isFetchingOwnership ? <><Loader size={12} className="spin-inline" /> Generating ownership...</> : 'Generate ownership details'}
                      </button>
                    )}
                  </div>
                )}



                <div className="glass-card nested-card">
                  <div className="section-heading compact">
                    <div>
                      <span className="section-step">Step 2</span>
                      <h3><Layers size={18} /> Configure analysis</h3>
                    </div>
                    <span className="section-note">Grid context, overlays, and analyst prompt</span>
                  </div>

                  <div className="input-group">
                    <label className="label-wrap"><span style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}><Zap size={15} /> Grid Substation (GSS)</span></label>
                    <div className="inline-field-row">
                      <select
                        className="input-field"
                        value={selectedGss}
                        onChange={(e) => setSelectedGss(e.target.value)}
                        disabled={nearbyGss.length === 0}
                        style={{ fontSize: '0.82rem' }}
                      >
                        {isFetchingGss ? (
                          <option value="">Scanning nearby substations...</option>
                        ) : nearbyGss.length === 0 ? (
                          <option value="">No GSS fetched yet</option>
                        ) : (
                          nearbyGss.map((g, i) => (
                            <option key={i} value={g.name}>
                              {g.name} — {g.distance_km} km | {g.capacity_mw || '—'} MW
                            </option>
                          ))
                        )}
                      </select>
                      <button type="button" onClick={fetchNearbyGss} className="btn-secondary" disabled={isFetchingGss}>
                        {isFetchingGss ? <Loader size={12} className="spin-inline" /> : <Search size={12} />} Scan
                      </button>
                    </div>
                    {nearbyGss.length > 0 && (
                      <div style={{ fontSize: '0.72rem', color: '#64748b', marginTop: '0.25rem' }}>
                        {nearbyGss.length} substation{nearbyGss.length > 1 ? 's' : ''} found within 20 km
                      </div>
                    )}
                  </div>

                  <div className="input-group">
                    <label className="label-wrap"><Maximize size={16} /> Area (Acres)</label>
                    <input type="number" step="any" required className="input-field" value={area} onChange={(e) => setArea(e.target.value)} />
                  </div>

                  <details className="advanced-options-details" style={{ marginTop: '0.5rem', borderTop: '1px solid rgba(0,0,0,0.05)', paddingTop: '0.75rem' }}>
                    <summary style={{ cursor: 'pointer', color: '#64748b', fontSize: '0.9rem', marginBottom: '0.5rem', outline: 'none', display: 'flex', alignItems: 'center', gap: '0.5rem', userSelect: 'none' }}>
                      <Layers size={14} /> Advanced Configuration
                    </summary>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', marginTop: '0.5rem' }}>


                      <LayerControlPanel lat={lat} lon={lon} area={area} onLayersChange={handleLayersChange} />
                    </div>
                  </details>
                </div>

              </form>
            </div>





            


          </div>
          {isLeftMinimized && (
            <div className="minimized-sidebar-label" onClick={() => setIsLeftMinimized(false)}>
              <Radar size={18} /> <span>Site Parameters</span>
            </div>
          )}
        </div>

        <div className="resize-handle left" onMouseDown={() => { setIsResizingLeft(true); document.body.style.cursor = 'col-resize'; }} />
          </div>

        <div className="gss-map-container">
          <div className="map-status-bar">
            <div className="map-status-pill"><MapPin size={14} /> {lat}, {lon}</div>
            <div className="map-status-pill"><Maximize size={14} /> {area} acres</div>
            <div className={`map-status-pill ${revenueMapActive ? 'active' : ''}`}><Layers size={14} /> {revenueMapActive ? 'Revenue overlay on' : 'Base imagery only'}</div>
            <div className={`map-status-pill ${selectedGssDistance ? 'active' : ''}`}><Zap size={14} /> {selectedGssDistance ? `${formatSummaryNumber(selectedGssDistance)} km to GSS` : 'GSS pending'}</div>
          </div>
          <MapContainer 
            center={[parseFloat(lat) || 27.0238, parseFloat(lon) || 71.9213]} 
            zoom={13} 
            style={{ height: '100%', width: '100%', zIndex: 0 }}
            zoomControl={false}
          >
            <TileLayer
              url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
              attribution='Tiles &copy; Esri &mdash; Source: Esri, i-cubed, USDA, USGS, AEX, GeoEye, Getmapping, Aerogrid, IGN, IGP, UPR-EGP, and the GIS User Community'
            />
            <MapEvents />

            {/* Active Parcel Marker */}
            {!isNaN(parseFloat(lat)) && !isNaN(parseFloat(lon)) && (
              <CircleMarker 
                center={[parseFloat(lat), parseFloat(lon)]} 
                radius={8} 
                pathOptions={{ color: '#ffffff', fillColor: 'var(--primary)', fillOpacity: 1, weight: 3 }}
              >
                <Popup>
                  <div className="parcel-popup-content">
                    <strong style={{ fontSize: '1.1rem', display: 'block', marginBottom: '0.4rem', color: 'var(--primary)' }}>
                      {propertyInfo?.village || 'Locating site...'}
                    </strong>
                    <div style={{ fontSize: '0.85rem', color: '#64748b', display: 'grid', gap: '0.2rem' }}>
                      <div><strong>District:</strong> {propertyInfo?.district || 'Fetching...'}</div>
                      <div><strong>Tehsil:</strong> {propertyInfo?.tehsil || 'Fetching...'}</div>
                      <div><strong>State:</strong> {propertyInfo?.state || 'Fetching...'}</div>
                      <div><strong>Area:</strong> {area} Acres</div>
                      <div style={{ marginTop: '0.4rem', paddingTop: '0.4rem', borderTop: '1px solid #e2e8f0', display: 'grid', gap: '0.2rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Nearest GSS:</span>
                          <span style={{ color: '#0f172a', fontWeight: 600 }}>{propertyInfo?.nearest_gss_km ? `${propertyInfo.nearest_gss_km} km` : 'Scanning...'}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                          <span>Avg Slope:</span>
                          <span style={{ color: '#0f172a', fontWeight: 600 }}>{propertyInfo?.avg_slope !== undefined ? `${propertyInfo.avg_slope}°` : 'Measuring...'}</span>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '0.2rem' }}>
                          <span>Data Source:</span>
                          <span style={{ color: 'var(--primary)', fontWeight: 600, fontSize: '0.75rem' }}>{portalInfo?.name || 'NIC Bhu-Naksha'}</span>
                        </div>
                      </div>
                      <div style={{ marginTop: '0.4rem', fontSize: '0.75rem', opacity: 0.8, color: '#94a3b8' }}>{lat}, {lon}</div>
                    </div>
                  </div>
                </Popup>
              </CircleMarker>
            )}
            
            <FeatureGroup>
              <EditControl
                position='topright'
                onCreated={(e) => {
                  const layer = e.layer;
                  if (layer instanceof L.Polygon) {
                    const coords = layer.getLatLngs()[0].map(latlng => [latlng.lat, latlng.lng]);
                    setPolygonCoords(coords);
                  }
                }}
                onEdited={(e) => {
                  e.layers.eachLayer((layer) => {
                    if (layer instanceof L.Polygon) {
                      const coords = layer.getLatLngs()[0].map(latlng => [latlng.lat, latlng.lng]);
                      setPolygonCoords(coords);
                    }
                  });
                }}
                onDeleted={() => setPolygonCoords(null)}
                draw={{
                  polyline: false,
                  circle: false,
                  rectangle: false,
                  circlemarker: false,
                  marker: false,
                }}
              />
            </FeatureGroup>

            {/* Analytical map overlays */}
            {activeTileLayers.map(layer => (
              <TileLayer key={layer.id} url={layer.tileUrl} opacity={0.75} />
            ))}

            {/* GSS Markers */}
            {nearbyGss.map((g, i) => (
              <CircleMarker 
                key={i} 
                center={[g.lat, g.lon]} 
                radius={6} 
                pathOptions={{ color: '#ffffff', fillColor: '#ef4444', fillOpacity: 1, weight: 2 }}
              >
                <Popup>{g.name} ({g.distance_km} km)</Popup>
              </CircleMarker>
            ))}

            {/* Path to selected GSS */}
            {selectedGssPos && (
              <Polyline 
                positions={[[parseFloat(lat), parseFloat(lon)], [selectedGssPos[0], selectedGssPos[1]]]} 
                pathOptions={{ color: '#38bdf8', weight: 4, dashArray: '5, 5' }} 
              />
            )}
          </MapContainer>
        </div>

        <div className="resize-handle right" onMouseDown={() => { setIsResizingRight(true); document.body.style.cursor = 'col-resize'; }} />

        <div className={`gss-analysis-panel ${isRightMinimized ? 'minimized' : ''}`} style={{ width: isRightMinimized ? '50px' : rightWidth + 'px', minWidth: isRightMinimized ? '50px' : 'unset' }}>
          <div className="analysis-panel-header">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                <MessageSquarePlus size={18} /> {!isRightMinimized && "Analysis Engine"}
              </div>
              <button onClick={() => setIsRightMinimized(!isRightMinimized)} className="minimize-toggle-btn" title={isRightMinimized ? "Expand" : "Minimize"}>
                {isRightMinimized ? <Maximize2 size={14} /> : <Minimize2 size={14} />}
              </button>
            </div>
          </div>
          <div className="analysis-panel-scroll" style={{ opacity: isRightMinimized ? 0 : 1, pointerEvents: isRightMinimized ? 'none' : 'auto', minWidth: isRightMinimized ? '0' : '400px' }}>
            {isRightMinimized && (
              <div className="minimized-sidebar-label right" onClick={() => setIsRightMinimized(false)}>
                <Radar size={18} /> <span>Report Engine</span>
              </div>
            )}

            <LandDiscoveryReportPanel
              area={area}
              loading={loading}
              report={report}
              error={error}
              revenueWarning={revenueWarning}
              selectedGssDistance={selectedGssDistance}
              reportRef={reportRef}
              onRunAnalysis={handleAnalyze}
              onExpandReport={() => setReportExpanded(true)}
              onDownloadPdf={handleDownloadPDF}
              intelTargetGss={intelTargetGss}
              setIntelTargetGss={setIntelTargetGss}
              intelText={intelText}
              setIntelText={setIntelText}
              onSubmitIntel={submitIntelligence}
              isSubmittingIntel={isSubmittingIntel}
              intelStatus={intelStatus}
              feedbackText={feedbackText}
              setFeedbackText={setFeedbackText}
              onSubmitFeedback={submitFeedback}
              isSubmittingFeedback={isSubmittingFeedback}
              feedbackSuccess={feedbackSuccess}
            />
          </div>
        </div>

        {reportExpanded && report && (
          <div className="ld-report-expanded">
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginBottom: '1.5rem', position: 'sticky', top: 0, zIndex: 10, background: 'rgba(15, 23, 42, 0.98)', padding: '0.5rem 0' }}>
              <button onClick={handleDownloadPDF} className="btn-primary" style={{ width: 'auto', padding: '0.6rem 1rem' }}>
                <Download size={16} /> Download PDF
              </button>
              <button onClick={() => setReportExpanded(false)} className="btn-secondary" style={{ padding: '0.6rem 1rem' }}>
                <Minimize2 size={16} /> Close Full Report
              </button>
            </div>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{report}</ReactMarkdown>
          </div>
        )}
      </div>
    ) : (
      <AutoSearchAgent setActiveTab={setActiveTab} />
    )}

    {/* Ownership Details Modal */}
    <OwnershipDetailsModal
      open={isOwnershipModalOpen}
      ownershipDetails={ownershipDetails}
      onClose={() => setIsOwnershipModalOpen(false)}
    />

    </>
  );
}

export default LandDiscoveryAgent;
