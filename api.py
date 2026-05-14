from fastapi import Depends, FastAPI, HTTPException, BackgroundTasks, UploadFile, File
import uuid
import json
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import os
from pydantic import BaseModel
import uvicorn
from typing import Optional, List, Dict, Any

from auth import require_admin, require_operator
from services.analysis_service import analyze_parcel as analyze_parcel_service
from services.analysis_service import auto_search as auto_search_service
from services.analysis_service import revenue_chat as revenue_chat_service
from services.geo_service import (
    get_chhattisgarh_admin_options as get_chhattisgarh_admin_options_service,
    get_chhattisgarh_village_survey_numbers as get_chhattisgarh_village_survey_numbers_service,
    get_gujarat_admin_options as get_gujarat_admin_options_service,
    get_layer_thumbnail as get_layer_thumbnail_service,
    get_layer_tile as get_layer_tile_service,
    get_location as get_location_service,
    get_polygon_ownership as get_polygon_ownership_service,
    get_plot_info as get_plot_info_service,
    get_revenue_wms_config as get_revenue_wms_config_service,
    get_substations as get_substations_service,
)
from services.grid_service import (
    extract_and_store_grid_data,
    get_structured_substations,
    save_feedback,
    save_grid_intelligence,
)
from services.csptcl_pdf_import import import_csptcl_existing_substations_pdf, import_csptcl_existing_substations_pdf_bytes, import_grid_locations_pdf_bytes
from services.portal_scraper import scrape_portals_with_playwright
import rag_manager
from services.crewai_service import run_target_gss_feasibility_crew
from settings import get_settings

app = FastAPI(title="Land Discovery Agent API")
settings = get_settings()

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
# ─── Parcel Analysis Models ────────────────────────────────────────────────
class ParcelQuery(BaseModel):
    lat: float
    lon: float
    area_acres: float
    polygon: Optional[List[List[float]]] = None
    custom_prompt: Optional[str] = None
    selected_layers: Optional[List[str]] = None
    layer_thumbnails: Optional[Dict[str, str]] = None
    gss_info: Optional[str] = None

class ParcelResponse(BaseModel):
    report: str

class TileUrlResponse(BaseModel):
    tileUrl: Optional[str] = None
    attribution: Optional[str] = None
    error: Optional[str] = None

class ThumbnailResponse(BaseModel):
    thumbnailUrl: Optional[str] = None
    label: Optional[str] = None
    error: Optional[str] = None


class PolygonOwnershipQuery(BaseModel):
    lat: float
    lon: float
    polygon: Optional[List[List[float]]] = None
    area_acres: Optional[float] = None
    state: str = "Rajasthan"
    survey_numbers: Optional[List[str]] = None
    admin_hierarchy: Optional[Dict[str, str]] = None


class SurveyOwnershipQuery(BaseModel):
    state: str = "Rajasthan"
    survey_numbers: List[str]
    admin_hierarchy: Optional[Dict[str, str]] = None
    area_acres: Optional[float] = None


class ChhattisgarhAdminOptionsResponse(BaseModel):
    districts: List[Dict[str, str]] = []
    tehsils: List[Dict[str, str]] = []
    ris: List[Dict[str, str]] = []
    villages: List[Dict[str, str]] = []
    selected: Dict[str, str] = {}
    portal: Optional[str] = None
    is_official: bool = True

class GujaratAdminOptionsResponse(BaseModel):
    districts: List[Dict[str, str]] = []
    talukas: List[Dict[str, str]] = []
    villages: List[Dict[str, str]] = []
    selected: Dict[str, str] = {}
    portal: Optional[str] = None
    is_official: bool = False


class ChhattisgarhVillageSurveyNumbersResponse(BaseModel):
    district_code: str
    tehsil_code: str
    ri_code: str
    village_code: str
    survey_numbers: List[str] = []
    survey_options: List[Dict[str, str]] = []
    portal: Optional[str] = None
    is_official: bool = True

# ─── Auto Search Models ────────────────────────────────────────────────────
class AutoSearchQuery(BaseModel):
    state: Optional[str] = None
    district: Optional[str] = None
    project_type: str = 'solar'      # 'solar', 'wind', 'both'
    capacity_mw: float = 100.0
    area_acres: float = 500.0
    substation_query: Optional[str] = None
    search_polygon: Optional[List[List[float]]] = None
    weights: Optional[Dict[str, float]] = None

class AutoSearchResponse(BaseModel):
    report: str
    candidates: List[Dict[str, Any]] = []
    search_center: Dict[str, Any] = {}  # {lat, lon, radius_km, display_name}
    

class RevenueChatQuery(BaseModel):
    records: List[Dict[str, Any]]
    question: str

class RevenueChatResponse(BaseModel):
    answer: str

# ─── HITL Feedback Models ──────────────────────────────────────────────────
class FeedbackItem(BaseModel):
    context: str
    correction: str

class GridIntelligenceItem(BaseModel):
    substation_name: str
    intelligence_text: str


class PortalScrapeQuery(BaseModel):
    start_urls: List[str]
    allowed_domains: Optional[List[str]] = None
    max_pages: int = 12
    max_depth: int = 1
    fast_mode: bool = True


class CsptclPdfImportQuery(BaseModel):
    pdf_url: str


class ImportJobResponse(BaseModel):
    success: bool
    job_id: Optional[str] = None
    message: Optional[str] = None

# ─── Layer Endpoints ───────────────────────────────────────────────────────
@app.get("/layers/{layer_id}/tile-url", response_model=TileUrlResponse)
def get_layer_tile_url(layer_id: str, lat: float, lon: float, area_acres: float = 100):
    result = get_layer_tile_service(layer_id, lat, lon, area_acres)
    if 'error' in result:
        raise HTTPException(status_code=500, detail=result['error'])
    return TileUrlResponse(tileUrl=result.get('tileUrl'), attribution=result.get('attribution'))


@app.get("/layers/{layer_id}/thumbnail", response_model=ThumbnailResponse)
def get_layer_thumbnail(layer_id: str, lat: float, lon: float, area_acres: float = 100):
    result = get_layer_thumbnail_service(layer_id, lat, lon, area_acres)
    if 'error' in result:
        raise HTTPException(status_code=500, detail=result['error'])
    return ThumbnailResponse(thumbnailUrl=result.get('thumbnailUrl'), label=result.get('label'))


# ─── Substations Endpoint ──────────────────────────────────────────────────
class SubstationResponse(BaseModel):
    name: str
    lat: float
    lon: float
    distance_km: float
    voltage: Optional[str] = None
    capacity_mw: Optional[int] = None

@app.get("/find-substations", response_model=List[SubstationResponse])
def find_substations(lat: float, lon: float, radius_m: int = 20000):
    try:
        return get_substations_service(lat, lon, radius_m)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.get("/location-details")
def location_details(lat: float, lon: float):
    try:
        return get_location_service(lat, lon)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/revenue/wms-config")
def get_wms_config(state: str = 'Rajasthan'):
    return get_revenue_wms_config_service(state)


@app.get("/revenue/plot-info")
def get_plot_info(lat: float, lon: float, state: str = 'Rajasthan'):
    try:
        return get_plot_info_service(lat, lon, state)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/revenue/polygon-ownership")
def get_polygon_ownership(query: PolygonOwnershipQuery, _: None = Depends(require_operator)):
    try:
        return get_polygon_ownership_service(
            query.lat,
            query.lon,
            query.area_acres,
            query.state,
            query.polygon,
            query.survey_numbers,
            query.admin_hierarchy,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/revenue/survey-ownership")
def get_survey_ownership(query: SurveyOwnershipQuery, _: None = Depends(require_operator)):
    """
    Ownership lookup when you only have survey/khasra numbers (no polygon required).
    Uses the same underlying revenue tooling as polygon ownership.
    """
    try:
        return get_polygon_ownership_service(
            0.0,
            0.0,
            query.area_acres,
            query.state,
            None,
            query.survey_numbers,
            query.admin_hierarchy,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/revenue/chhattisgarh/admin-options", response_model=ChhattisgarhAdminOptionsResponse)
def get_chhattisgarh_admin_options(
    district_code: Optional[str] = None,
    tehsil_code: Optional[str] = None,
    ri_code: Optional[str] = None,
    _: None = Depends(require_operator),
):
    try:
        result = get_chhattisgarh_admin_options_service(district_code, tehsil_code, ri_code)
        return ChhattisgarhAdminOptionsResponse(**result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/revenue/chhattisgarh/village-survey-numbers", response_model=ChhattisgarhVillageSurveyNumbersResponse)
def get_chhattisgarh_village_survey_numbers(
    district_code: str,
    tehsil_code: str,
    ri_code: str,
    village_code: str,
    _: None = Depends(require_operator),
):
    try:
        result = get_chhattisgarh_village_survey_numbers_service(
            district_code,
            tehsil_code,
            ri_code,
            village_code,
        )
        return ChhattisgarhVillageSurveyNumbersResponse(**result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/revenue/gujarat/admin-options", response_model=GujaratAdminOptionsResponse)
def get_gujarat_admin_options(
    district_code: Optional[str] = None,
    taluka_code: Optional[str] = None,
    _: None = Depends(require_operator),
):
    try:
        result = get_gujarat_admin_options_service(district_code, taluka_code)
        return GujaratAdminOptionsResponse(**result)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Parcel Analysis Endpoint ──────────────────────────────────────────────
@app.post("/analyze", response_model=ParcelResponse)
def analyze_parcel(query: ParcelQuery, _: None = Depends(require_operator)):
    try:
        result = analyze_parcel_service(
            query.lat,
            query.lon,
            query.area_acres,
            query.polygon,
            query.custom_prompt,
            query.selected_layers or [],
            query.layer_thumbnails or {},
            query.gss_info,
        )
        return ParcelResponse(report=result["report"])
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


# ─── Auto Search Endpoint ──────────────────────────────────────────────────
@app.post("/auto-search", response_model=AutoSearchResponse)
def auto_search(query: AutoSearchQuery, _: None = Depends(require_operator)):
    """
    Automatically screens a search area for optimal solar/wind project sites.
    Uses OSM Nominatim to resolve State/District -> Coordinates & bounds.
    Uses GEE grid scoring + OSM substation finding + Gemini AI ranked report.
    """
    try:
        result = auto_search_service(
            state=query.state,
            district=query.district,
            project_type=query.project_type,
            capacity_mw=query.capacity_mw,
            area_acres=query.area_acres,
            substation_query=query.substation_query,
            search_polygon=query.search_polygon,
            weights=query.weights,
        )
        return AutoSearchResponse(
            report=result.get('report', ''),
            candidates=result.get('candidates', []),
            search_center=result.get('search_center', {})
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/revenue/chat", response_model=RevenueChatResponse)
def revenue_chat(query: RevenueChatQuery, _: None = Depends(require_operator)):
    try:
        answer = revenue_chat_service(query.records, query.question)
        return RevenueChatResponse(answer=answer)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# ─── HITL Feedback Endpoint ────────────────────────────────────────────────
@app.post("/feedback")
async def submit_feedback(item: FeedbackItem, _: None = Depends(require_admin)):
    try:
        return save_feedback(item.context, item.correction)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@app.post("/upload-intelligence")
async def upload_intelligence(item: GridIntelligenceItem, _: None = Depends(require_admin)):
    try:
        return save_grid_intelligence(item.substation_name, item.intelligence_text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# ─── Grid Mapping Engine Endpoints ─────────────────────────────────────────

class GridExtractionQuery(BaseModel):
    text: str

class CrewAIFeasibilityQuery(BaseModel):
    gss_name: str
    gss_coordinates: str
    solar_capacity: str

async def run_crew_in_background(job_id: str, gss_name: str, gss_coordinates: str, solar_capacity: str):
    rag_manager.update_crew_job(job_id, "RUNNING")
    result = run_target_gss_feasibility_crew(gss_name, gss_coordinates, solar_capacity)
    if result.get("success"):
        rag_manager.update_crew_job(job_id, "COMPLETED", report=result.get("report"))
    else:
        rag_manager.update_crew_job(job_id, "FAILED", error=result.get("error"))

@app.post("/api/grid-engine/132kv-feasibility")
async def run_crewai_feasibility_api(query: CrewAIFeasibilityQuery, background_tasks: BackgroundTasks, _: None = Depends(require_admin)):
    job_id = str(uuid.uuid4())
    rag_manager.create_crew_job(job_id, query.gss_name)
    background_tasks.add_task(run_crew_in_background, job_id, query.gss_name, query.gss_coordinates, query.solar_capacity)
    return {"success": True, "job_id": job_id}

@app.get("/api/grid-engine/feasibility-status/{job_id}")
async def get_feasibility_status(job_id: str, _: None = Depends(require_admin)):
    job = rag_manager.get_crew_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"success": True, "job": job}

@app.get("/api/grid-engine/active-jobs")
async def get_active_jobs(_: None = Depends(require_admin)):
    jobs = rag_manager.get_active_crew_jobs()
    return {"success": True, "jobs": jobs}

@app.post("/api/grid-engine/extract")
async def extract_grid_data_api(query: GridExtractionQuery, _: None = Depends(require_admin)):
    result = extract_and_store_grid_data(query.text)
    if not result.get("success"):
        raise HTTPException(status_code=500, detail=result.get("error"))
    return result

@app.post("/api/grid-engine/scrape-portals")
async def scrape_portals_api(query: PortalScrapeQuery, _: None = Depends(require_admin)):
    if not query.start_urls:
        raise HTTPException(status_code=400, detail="start_urls is required")
    return scrape_portals_with_playwright(
        start_urls=query.start_urls,
        allowed_domains=query.allowed_domains,
        max_pages=query.max_pages,
        max_depth=query.max_depth,
        fast_mode=query.fast_mode,
    )


@app.post("/api/grid-engine/import-csptcl-pdf")
async def import_csptcl_pdf_api(query: CsptclPdfImportQuery, _: None = Depends(require_admin)):
    if not query.pdf_url.strip():
        raise HTTPException(status_code=400, detail="pdf_url is required")
    return import_csptcl_existing_substations_pdf(query.pdf_url.strip())


@app.post("/api/grid-engine/import-csptcl-pdf-upload")
async def import_csptcl_pdf_upload_api(file: UploadFile = File(...), _: None = Depends(require_admin)):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="PDF file is empty")
    return import_csptcl_existing_substations_pdf_bytes(content, source_name=file.filename or "uploaded.pdf")


@app.post("/api/grid-engine/import-csptcl-pdf-upload-async", response_model=ImportJobResponse)
async def import_csptcl_pdf_upload_async_api(background_tasks: BackgroundTasks, file: UploadFile = File(...), _: None = Depends(require_admin)):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="PDF file is empty")
    job_id = str(uuid.uuid4())
    rag_manager.create_crew_job(job_id, file.filename or "uploaded.pdf")

    def _run_import():
        rag_manager.update_crew_job(job_id, "RUNNING")
        result = import_csptcl_existing_substations_pdf_bytes(content, source_name=file.filename or "uploaded.pdf")
        if result.get("success"):
            rag_manager.update_crew_job(job_id, "COMPLETED", report=json.dumps(result))
        else:
            rag_manager.update_crew_job(job_id, "FAILED", error=result.get("error"))

    background_tasks.add_task(_run_import)
    return ImportJobResponse(success=True, job_id=job_id, message="Import started")


@app.post("/api/grid-engine/import-grid-pdf-upload-async", response_model=ImportJobResponse)
async def import_grid_pdf_upload_async_api(background_tasks: BackgroundTasks, file: UploadFile = File(...), _: None = Depends(require_admin)):
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="PDF file is empty")
    job_id = str(uuid.uuid4())
    rag_manager.create_crew_job(job_id, file.filename or "uploaded.pdf")

    def _run_import():
        rag_manager.update_crew_job(job_id, "RUNNING")
        result = import_grid_locations_pdf_bytes(content, source_name=file.filename or "uploaded.pdf")
        if result.get("success"):
            rag_manager.update_crew_job(job_id, "COMPLETED", report=json.dumps(result))
        else:
            rag_manager.update_crew_job(job_id, "FAILED", error=result.get("error"))

    background_tasks.add_task(_run_import)
    return ImportJobResponse(success=True, job_id=job_id, message="Import started")

@app.get("/api/grid-engine/substations")
async def get_grid_engine_substations():
    try:
        return get_structured_substations()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

# ─── Static Files / Frontend ───────────────────────────────────────────────
frontend_path = os.path.join(os.path.dirname(__file__), "frontend/dist")
if os.path.exists(frontend_path):
    app.mount("/", StaticFiles(directory=frontend_path, html=True), name="frontend")

if __name__ == "__main__":
    uvicorn.run("api:app", host="0.0.0.0", port=8000, reload=True)
