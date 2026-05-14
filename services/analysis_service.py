from typing import Dict, List, Optional, Any

from agent import agent_evaluate_parcel, agent_chat_with_records
from auto_search_agent import agent_auto_search
from services.revenue_chat_crew import run_revenue_chat_crew


def analyze_parcel(
    lat: float,
    lon: float,
    area_acres: float,
    polygon: Optional[List[List[float]]] = None,
    custom_prompt: Optional[str] = None,
    selected_layers: Optional[List[str]] = None,
    layer_thumbnails: Optional[Dict[str, str]] = None,
    gss_info: Optional[str] = None,
):
    report = agent_evaluate_parcel(
        lat,
        lon,
        area_acres,
        polygon,
        custom_prompt,
        selected_layers or [],
        layer_thumbnails or {},
        gss_info,
    )
    return {"report": report}


def auto_search(
    state: Optional[str],
    district: Optional[str],
    project_type: str,
    capacity_mw: float,
    area_acres: float,
    substation_query: Optional[str] = None,
    search_polygon: Optional[List[List[float]]] = None,
    weights: Optional[Dict[str, float]] = None,
):
    return agent_auto_search(
        state=state,
        district=district,
        project_type=project_type,
        capacity_mw=capacity_mw,
        area_acres=area_acres,
        substation_query=substation_query,
        search_polygon=search_polygon,
        weights=weights,
    )


def revenue_chat(records: List[Dict[str, Any]], question: str):
    try:
        crew_result = run_revenue_chat_crew(records, question)
        return crew_result.get("answer") or agent_chat_with_records(records, question)
    except Exception:
        return agent_chat_with_records(records, question)
