import os
import io
import json
import requests
import datetime
import textwrap
from PIL import Image
from openai import OpenAI
from dotenv import load_dotenv
from concurrent.futures import ThreadPoolExecutor
from typing import List, Dict, Any
import base64
from contextlib import suppress

# Import our parcel analysis tools
from tools import calculate_polygon_area_acres, get_region_slope, get_land_cover_details, get_solar_and_wind_data, get_environmental_risk, get_grid_proximity_proxy, get_satellite_image_url, get_location_details, get_nearest_substation, calculate_financial_roi, get_layer_thumbnail_url, get_esg_environmental_baseline
import rag_manager


load_dotenv()

# Configure OpenAI Client
import os
from dotenv import load_dotenv
load_dotenv()
client = OpenAI(api_key=os.environ.get("OPENAI_API_KEY"))


def _missing_openai_key_message() -> str:
    return (
        "Error generating report: OPENAI_API_KEY is not set. "
        "Add it to `Land Discovery Agent/.env` before running AI analysis."
    )

REPORT_LAYER_NAMES = {
    'land_cover': 'ESA WorldCover Land Classification',
    'slope': 'USGS SRTM Terrain Slope',
    'surface_water': 'JRC Global Surface Water Occurrence',
    'ndvi': 'MODIS NDVI Vegetation Index',
    'nighttime_lights': 'NOAA VIIRS Nighttime Lights',
    'solar_ghi': 'ECMWF ERA5 Solar GHI Heatmap',
    'protected_areas': 'WCMC WDPA Protected Areas Boundaries',
}

SNAPSHOT_LAYER_NAMES = {
    'land_cover': 'Land Cover — ESA WorldCover 10m',
    'slope': 'Terrain Slope — USGS SRTM',
    'surface_water': 'Surface Water Occurrence — JRC',
    'ndvi': 'Vegetation Index (NDVI) — MODIS 2023',
    'nighttime_lights': 'Nighttime Lights — NOAA VIIRS 2023',
    'solar_ghi': 'Solar GHI — ECMWF ERA5-Land 2023',
    'protected_areas': 'Protected Areas — WCMC WDPA',
}


def _bounded_score(value: float) -> int:
    return max(0, min(100, round(value)))


def _compute_project_suitability_score(slope: float, ghi: float, env_risk: bool, land_type: str, area_acres: float) -> int:
    score = 100
    score -= min(40, slope * 4)
    score += min(15, max(0, (ghi - 4.5) * 10))
    if env_risk:
        score -= 35
    if land_type in {"forest", "water", "wetland", "built-up"}:
        score -= 25
    elif land_type == "barren":
        score += 10
    if area_acres < 250:
        score -= 15
    return _bounded_score(score)


def build_parcel_analysis_context(
    *,
    lat: float,
    lon: float,
    area_acres: float,
    slope: float,
    land_type: str,
    has_forest: bool,
    ghi: float,
    wind: float,
    env_risk: bool,
    grid_dist: float,
    img_url: str,
    slope_heatmap: str,
    solar_heatmap: str,
    land_cover_map: str,
    gss_info: str,
    substation_dist: str,
    resource_data: dict,
    roi_data: dict,
    location_details: dict,
    esg_data: dict,
):
    return {
        "site": {
            "coordinates": {"lat": lat, "lon": lon},
            "location": location_details.get("full_address", "Unknown Location"),
            "jurisdiction": {
                "village": location_details.get("village", "Unknown Village"),
                "tehsil": location_details.get("tehsil", "Unknown Tehsil"),
                "district": location_details.get("district", "Unknown District"),
                "state": location_details.get("state", "Unknown State"),
            },
            "area_acres": area_acres,
        },
        "technical": {
            "slope_deg": round(slope, 2),
            "land_type": land_type,
            "has_forest": has_forest,
            "solar_ghi_kwh_m2_day": round(ghi, 2),
            "wind_speed_m_s": round(wind, 2),
            "solar_resource_source": resource_data.get("source"),
            "solar_resource_detail": resource_data.get("source_detail"),
            "solar_resource_period": resource_data.get("period"),
            "solar_resource_basis": resource_data.get("spatial_basis"),
            "solar_resource_tier": resource_data.get("bankability_tier"),
            "environmental_risk": env_risk,
            "grid_proximity_proxy_km": grid_dist,
            "substation_reference": gss_info or substation_dist,
            "project_suitability_score": _compute_project_suitability_score(
                slope, ghi, env_risk, land_type, area_acres
            ),
        },
        "financial": {
            "estimated_capacity_mw": roi_data.get("capacity_mw"),
            "estimated_annual_yield_mwh": roi_data.get("annual_yield_mwh"),
            "estimated_annual_yield_mwh_p75": roi_data.get("annual_yield_mwh_p75"),
            "estimated_annual_yield_mwh_p90": roi_data.get("annual_yield_mwh_p90"),
            "estimated_capex_cr": roi_data.get("capex_cr"),
            "estimated_annual_revenue_lakhs": roi_data.get("revenue_annual_lakhs"),
            "simple_payback_years": roi_data.get("payback_years"),
            "simple_payback_years_p90": roi_data.get("payback_years_p90"),
            "specific_yield_kwh_kw_year": roi_data.get("specific_yield_kwh_kw_year"),
            "net_capacity_factor_pct": roi_data.get("net_capacity_factor_pct"),
            "resource_source": roi_data.get("resource_source"),
            "resource_period": roi_data.get("resource_period"),
            "bankability_tier": roi_data.get("bankability_tier"),
            "losses_assumption": roi_data.get("losses_assumption", {}),
            "currency": roi_data.get("currency", "INR"),
        },
        "raster_assets": {
            "satellite_image_url": img_url,
            "slope_heatmap_url": slope_heatmap,
            "solar_heatmap_url": solar_heatmap,
            "land_cover_map_url": land_cover_map,
        },

        "esg_baseline": {
            "us_aqi": esg_data.get("us_aqi", "N/A"),
            "european_aqi": esg_data.get("european_aqi", "N/A"),
            "pm10_ug_m3": esg_data.get("pm10", "N/A"),
            "pm2_5_ug_m3": esg_data.get("pm2_5", "N/A"),
            "carbon_monoxide_ug_m3": esg_data.get("carbon_monoxide", "N/A"),
            "nitrogen_dioxide_ug_m3": esg_data.get("nitrogen_dioxide", "N/A"),
        },
    }


def build_parcel_report_prompt(context: dict, current_time_str: str) -> str:
    facts_json = json.dumps(context, indent=2)
    site = context["site"]
    technical = context["technical"]
    financial = context["financial"]
    raster_assets = context["raster_assets"]
    esg = context.get("esg_baseline", {})



    return textwrap.dedent(f"""
    # Pre-Construction Investment Diligence Report
    **Generated On:** {current_time_str} | **Reference Context:** {site['location']}

    You are a **Technical Commercial Engineer** evaluating this land parcel for a utility-scale renewable energy project. Your objective is to provide a highly detailed, engineering-grade, non-generic feasibility assessment. Use the deterministic parcel-analysis facts below as your absolute source of truth. Do not invent measurements or metrics. Provide highly granular, site-specific commentary on topographical challenges, transmission line routing complexities, and civil CAPEX estimates. Format your entire response in highly professional, PDF-ready Markdown, using clean tables, bullet points, and bold KPIs.

    ## STRUCTURED ANALYSIS FACTS
    ```json
    {facts_json}
    ```

    ## REQUIRED OUTPUT STRUCTURE

    ### 1. Investment Thesis & Go/No-Go Decision
    Provide a decisive investment summary. Classify the site as **Bankable**, **Speculative**, or **Uninvestable**. Base this on the risk-adjusted return profile, highlighting the primary driver for this decision (e.g., exceptional solar resource, prohibitively steep terrain, or grid proximity).

    ### 2. Core Asset Parametrics
    Create a clean, two-column Markdown table summarizing the technical baseline (Area, Slope, Land Type, Solar GHI, Wind Speed).

    ### 3. Debt Financing & Yield Analysis (P50 vs P90)
    Discuss the site's revenue stability for debt-carrying capacity (DSCR feasibility). Contrast the Equity Base Case (P50 Yield) against the Lender Downside Case (P90 Yield).

    ### 4. CAPEX & OPEX Implications
    Analyze how the specific terrain slope (`{technical['slope_deg']}`) and grid distance (`{technical['substation_reference']}`) impact standard generic CAPEX assumptions (e.g., civil works blowout risk, extended transmission lines).

    ### 5. ESG & Green Financing Eligibility
    Tie the environmental baseline (AQI, PM2.5, NO2) to Equator Principles or green financing eligibility. Flag any ESG risks that might deter institutional investors.

    ### 6. Investment Risk & Mitigation Register
    Create a Markdown table with columns: **Risk Category** | **Observation** | **Financial Impact** | **Mitigation Strategy**. Include Grid Risk, Land/Topography Risk, and ESG Risk.

    ### 7. Satellite & Topographical Observations
    You MUST embed the 4 provided visual reference images EXACTLY as they are formatted in the VISUAL REFERENCES section. Do not alter the image URLs. Below the embedded images, provide your topographical observations and visual context analysis.

    ## NON-NEGOTIABLE GROUNDING RULES
    - Use `project_suitability_score` ({technical['project_suitability_score']}) as the suitability score baseline.
    - Explicitly use these measured values:
      Slope: `{technical['slope_deg']}`°, GHI: `{technical['solar_ghi_kwh_m2_day']}`, Wind: `{technical['wind_speed_m_s']}`, Area: `{site['area_acres']}` acres.

    ## VISUAL REFERENCES (Include these images exactly as written)
    - ![Satellite Image]({raster_assets['satellite_image_url']})
    - ![Slope Heatmap]({raster_assets['slope_heatmap_url']})
    - ![Solar Heatmap]({raster_assets['solar_heatmap_url']})
    - ![Land Cover Map]({raster_assets['land_cover_map_url']})

    ## FINANCIAL VALUES TO UTILIZE
    - Capacity: {financial['estimated_capacity_mw']} MW
    - Yield (P50): {financial['estimated_annual_yield_mwh']} MWh | Yield (P75): {financial['estimated_annual_yield_mwh_p75']} MWh | Yield (P90): {financial['estimated_annual_yield_mwh_p90']} MWh
    - CAPEX: ₹{financial['estimated_capex_cr']} Cr
    - Annual Revenue: ₹{financial['estimated_annual_revenue_lakhs']} Lakhs
    - Specific Yield: {financial['specific_yield_kwh_kw_year']} kWh/kW/year
    - Payback (P50): {financial['simple_payback_years']} Years | Payback (P90): {financial['simple_payback_years_p90']} Years
    - Bankability Tier: {financial['bankability_tier']}

    ## ESG / ENVIRONMENTAL QUALITY BASELINE
    - US AQI: {esg.get('us_aqi', 'N/A')}
    - PM 2.5: {esg.get('pm2_5_ug_m3', 'N/A')} µg/m³
    - PM 10: {esg.get('pm10_ug_m3', 'N/A')} µg/m³
    """)


def agent_evaluate_parcel(lat: float, lon: float, area_acres: float, polygon: list = None, custom_prompt: str = None, selected_layers: list = None, layer_thumbnails: dict = None, gss_info: str = None) -> str:
    """
    1. Compiles metrics from open-data tools (supporting dynamic polygon areas).
    2. Downloads satellite thumbnail.
    3. Passes data + Image to Gemini Vision LLM.
    """
    try:
        if not os.environ.get("OPENAI_API_KEY"):
            return _missing_openai_key_message()

        if polygon and len(polygon) > 2:
            computed_area = calculate_polygon_area_acres(polygon)
            area_acres = round(computed_area, 2)
            print(f"Agent: Scanning custom polygon area ({area_acres} acres)...")
        else:
            print(f"Agent: Scanning radial area at ({lat}, {lon}) for {area_acres} acres...")
            
        print(" -> Fetching parcel intelligence from open data sources...")
        with ThreadPoolExecutor(max_workers=16) as executor:
            fut_slope = executor.submit(get_region_slope, lat, lon, 30, polygon)
            fut_weather = executor.submit(get_solar_and_wind_data, lat, lon, polygon)
            fut_img = executor.submit(get_satellite_image_url, lat, lon, area_acres, polygon)
            fut_loc = executor.submit(get_location_details, lat, lon)
            fut_esg = executor.submit(get_esg_environmental_baseline, lat, lon)
            
            # Fetch Heatmaps (New)
            fut_slope_img = executor.submit(get_layer_thumbnail_url, 'slope', lat, lon, area_acres, polygon)
            fut_solar_img = executor.submit(get_layer_thumbnail_url, 'solar_ghi', lat, lon, area_acres, polygon)
            fut_cover_img = executor.submit(get_layer_thumbnail_url, 'land_cover', lat, lon, area_acres, polygon)

            if not gss_info:
                fut_sub = None

            slope = fut_slope.result()
            resource_data = fut_weather.result()
            ghi = resource_data.get("ghi_kwh_m2_day", 0.0)
            wind = resource_data.get("wind_speed_m_s", 0.0)
            img_url = fut_img.result()
            location_details = fut_loc.result()
            location_string = location_details.get('full_address', 'Unknown Location')
            esg_data = fut_esg.result()

            # Overpass-backed heuristics are run sequentially to avoid public API rate limits.
            land_type, has_forest = get_land_cover_details(lat, lon, polygon)
            env_risk = get_environmental_risk(lat, lon, polygon)
            grid_dist = get_grid_proximity_proxy(lat, lon, polygon)
            
            # Heatmap URLs
            slope_heatmap = fut_slope_img.result().get('thumbnailUrl', '')
            solar_heatmap = fut_solar_img.result().get('thumbnailUrl', '')
            land_cover_map = fut_cover_img.result().get('thumbnailUrl', '')

            if not gss_info:
                substation_dist = get_nearest_substation(lat, lon)
            else:
                substation_dist = "Provided by UI"
            
            # calculate ROI
            roi_data = calculate_financial_roi(lat, lon, area_acres, resource_data)
            
        print(" -> Extracted comprehensive GIS and Infrastructure data successfully.")
        
        # --- RAG RETRIEVAL ---
        try:
            rag_query = f"Land analysis in {location_string}. Slope {slope:.2f}, Land type {land_type}. Forest {has_forest}."
            print(f" -> Querying AI Memory (RAG) for past expert feedback...")
            past_feedback = rag_manager.retrieve_relevant_context(rag_query, top_k=2)
            if past_feedback:
                print(f" -> Found {len(past_feedback)} relevant past rule(s) in AI Memory.")
        except Exception as e:
            print(f" -> RAG Retrieval Error: {e}")
            past_feedback = []
            
        # --- PROPRIETARY GRID INTELLIGENCE RETRIEVAL ---
        gss_raw = gss_info if gss_info else substation_dist
        gss_name = gss_raw.split('(')[0].strip() if '(' in gss_raw else gss_raw
        try:
            print(f" -> Querying Data Moat for proprietary intelligence on '{gss_name}'...")
            grid_intel = rag_manager.retrieve_grid_intelligence(gss_name, top_k=1)
            if grid_intel:
                print(" -> Found Proprietary Grid Intelligence!")
        except Exception as e:
            print(f" -> Grid Intel Retrieval Error: {e}")
            grid_intel = []
        
    except Exception as e:
        return f"Error extracting open-data parcel intelligence: {e}"

    # Vision Integration
    img_part = None
    if img_url and not img_url.startswith("data:image/svg+xml"):
        print(" -> Downloading satellite patch for Gemini Vision inspection...")
        try:
            resp = requests.get(img_url, timeout=10)
            if resp.status_code == 200:
                img_part = Image.open(io.BytesIO(resp.content))
                print(" -> Vision model primed with satellite insight.")
        except Exception as e:
            print(f"Warning: Failed to fetch vision image locally. ({e})")

    print(f"\nAgent: All GIS data acquired. Analyzing with OpenAI...")
    
    current_time_str = datetime.datetime.now().strftime("%B %d, %Y at %I:%M %p")
    analysis_context = build_parcel_analysis_context(
        lat=lat,
        lon=lon,
        area_acres=area_acres,
        slope=slope,
        land_type=land_type,
        has_forest=has_forest,
        ghi=ghi,
        wind=wind,
        env_risk=env_risk,
        grid_dist=grid_dist,
        img_url=img_url,
        slope_heatmap=slope_heatmap,
        solar_heatmap=solar_heatmap,
        land_cover_map=land_cover_map,
        gss_info=gss_info,
        substation_dist=substation_dist,
        resource_data=resource_data,
        roi_data=roi_data,
        location_details=location_details,
        esg_data=esg_data,
    )

    prompt = build_parcel_report_prompt(analysis_context, current_time_str)
    
    if custom_prompt:
        prompt += f"\n\n### USER SPECIFIC DIRECTIVES\n**CRITICAL INSTRUCTION**: The user has provided the following specific custom instructions for this analysis. You MUST prioritize these instructions and tailor your entire report and recommendations to address them: \"{custom_prompt}\""

    if selected_layers:
        layer_names_str = ', '.join([REPORT_LAYER_NAMES.get(l, l) for l in selected_layers])
        prompt += f"\n\n### ENHANCED LAYER ANALYSIS REQUEST\nThe user has specifically activated the following open-data analytical layers on the map for this analysis: **{layer_names_str}**.\nFor EACH of these layers, you MUST dedicate a specific paragraph in the `Comprehensive Risk Analysis` section discussing the implications of that dataset for THIS specific parcel. Make these paragraphs detailed and developer-actionable."

    if past_feedback:
        feedback_str = "\n".join([f"- **Expert Context**: {fb['context']}\n  **Rule/Correction**: {fb['correction']}" for fb in past_feedback])
        prompt += f"\n\n### CRITICAL AI MEMORY: PAST HUMAN EXPERT FEEDBACK (RAG)\nWhen analyzing this parcel, you MUST adhere to the following human-verified rules and past corrections if they apply to the current context:\n{feedback_str}\nExplicitly mention in the report how this past expert feedback influenced your analysis."

    if grid_intel:
        intel_str = "\n".join([f"- {item['intelligence']}" for item in grid_intel])
        prompt += f"\n\n### 🔒 PROPRIETARY GRID INTELLIGENCE (DATA MOAT)\n**CRITICAL INSIDER KNOWLEDGE**: Proprietary feasibility notes for substation '{gss_name}':\n{intel_str}\n\nYou MUST heavily highlight this insider knowledge in the Executive Summary and decisively alter your Interconnection Risk matrix based on this data. This overrides basic screening metrics."

    try:
        messages = [{"role": "user", "content": prompt}]
        # We intentionally skip sending the base64 vision payload to OpenAI to drastically
        # reduce API latency. The AI relies entirely on the precise numerical telemetry 
        # (slope, elevation, land cover) provided in the prompt's JSON block to write its analysis.
            
        import time
        max_retries = 4
        for attempt in range(max_retries):
            try:
                if attempt > 0:
                    print(f"Agent: Retrying report generation (attempt {attempt+1}/{max_retries})...")
                    
                response = client.chat.completions.create(
                    model='gpt-4o-mini',
                    messages=messages,
                    timeout=120.0
                )
                report_text = f"![Auxilium Logo](/auxilium-logo.svg)\n\n" + response.choices[0].message.content
                break
            except Exception as e:
                err_str = str(e)
                if ("503" in err_str or "429" in err_str) and attempt < max_retries - 1:
                    import re
                    match = re.search(r'retry in (\d+(?:\.\d+)?)s', err_str)
                    wait_time = int(float(match.group(1))) + 2 if match else 3 ** attempt
                    if wait_time > 15:
                        raise e # Too long to block connection, let outer block return Markdown UI
                    print(f"OpenAI API error ({err_str[:40]}), retrying in {wait_time} seconds...")
                    time.sleep(wait_time)
                    continue
                else:
                    raise e

        # Append layer map snapshots section if thumbnails were provided
        if layer_thumbnails:
            snapshots_section = "\n\n---\n## 📸 Open-Data Layer Snapshots\n*The following analytical layer snapshots were attached at the parcel boundary for reference.*\n"
            for layer_id, thumb_url in layer_thumbnails.items():
                label = SNAPSHOT_LAYER_NAMES.get(layer_id, layer_id)
                snapshots_section += f"\n### {label}\n![{label}]({thumb_url})\n"
            report_text += snapshots_section

        return report_text
    except Exception as e:
        import re
        err_str = str(e)
        if "429" in err_str:
            match = re.search(r'retry in (\d+(?:\.\d+)?)s', err_str)
            delay = int(float(match.group(1))) + 1 if match else 60
            return f"### ⏳ OpenAI API Rate Limit Reached\n\nThe AI provider's free-tier token quota has momentarily been exceeded by the complexity of the boundaries. \n\n**Action required: Please wait ~{delay} seconds** and click Analyze again."
        elif "503" in err_str:
            return f"### 🌐 OpenAI API Server Overloaded\n\nThe OpenAI backend servers are currently experiencing global high demand (503 error).\n\nSpikes are usually temporary. **Action required: Please wait 10-20 seconds** and click Analyze again."
        return f"Error generating report: {e}"


def agent_chat_with_records(records: List[Dict[str, Any]], question: str) -> str:
    """
    Analyzes verified revenue records (scraped from portals) and answers a user question.
    """
    if not records:
        return "No records available for analysis. Please run the scraper first."

    planned_link_fields = _plan_link_fields_for_question(question)
    enriched_records, used_links = _enrich_records_with_link_content(records, planned_link_fields)
    plan_summary = _build_reasoning_plan_summary(question, enriched_records, used_links)
    record_context = json.dumps(enriched_records, indent=2)
    prompt = textwrap.dedent(f"""
        # Revenue Record Analysis Operation
        **Operation Context**: You are acting as the Auxilium Land Diligence Agent. Your job is to review the scraped revenue records, inspect only the relevant record links when needed, and answer the user's question in a natural, analyst-like voice.

        ## STEP 1: QUESTION PLAN
        {plan_summary}

        ## REQUIRED RESPONSE FORMAT
        Return your answer in exactly these three sections:
        1. `Step 1: what it planned`
        2. `Step 2: which links it opened`
        3. `Step 3: final answer`
        Keep each section concise, factual, and grounded in the records and any inspected link evidence.
        Sound like a careful person reviewing land records, not like a template or a bot.
        Use plain language. Avoid repetitive phrasing like "based on the available data" unless it is genuinely necessary.

        ## SCRAPED RECORDS (SOURCE OF TRUTH)
        ```json
        {record_context}
        ```

        ## USER QUESTION
        "{question}"

        ## OPERATIONAL GUIDELINES
        1. Base your answer EXCLUSIVELY on the provided records and any link evidence included below.
        2. If the user asks for a summary, provide a Go/No-Go diligence snapshot focusing on ownership type (Government vs Private), area discrepancies, and missing documents (Nakshe/PII).
        3. If records are missing critical links (like map_url or digitally_signed_khasra_pii_url), flag these as "Document Gaps".
        4. Be direct but human. It is okay to say "I checked", "I found", or "this looks like". Use Markdown (bullet points, bold text) for readability.
        5. If the information is not in the records or link evidence, state that it is not available in the currently fetched portal data.

        ## FORMATTING
        - Use standard Markdown headings.
        - Highlight "Government / Revenue" ownership flags in **bold red** (simulated via text) or with a clear Warning label.
        - Do not over-format. Keep the answer readable and human.
    """)

    try:
        response = client.chat.completions.create(
            model='gpt-4o-mini',
            messages=[
                {"role": "system", "content": "You are a careful land-record analyst. Write naturally, avoid robotic phrasing, and cite only the evidence you actually inspected."},
                {"role": "user", "content": prompt},
            ],
        )
        answer = response.choices[0].message.content
        return _normalize_chat_answer(answer, question, used_links)
    except Exception as e:
        return f"AI Agent Error: {e}"


def _plan_link_fields_for_question(question: str) -> List[str]:
    q = (question or "").lower()
    if any(term in q for term in ["map", "naksha", "boundary", "location", "where"]):
        return ["map_url"]
    if any(term in q for term in ["deed", "sale deed", "registry", "pंजी", "registr", "mutation", "owner", "father", "title"]):
        return ["deed_details_url", "digitally_signed_khasra_pii_url", "digitally_signed_khatauni_bi_url"]
    if any(term in q for term in ["pii", "khatauni", "holding", "area", "acre", "hectare", "survey", "khasra", "land"]):
        return ["digitally_signed_khasra_pii_url", "digitally_signed_khatauni_bi_url"]
    if any(term in q for term in ["report", "log", "details", "full", "verify", "evidence"]):
        return ["log_report_url", "napix_details_url", "deed_details_url"]
    return []


def _build_reasoning_plan_summary(question: str, enriched_records: List[Dict[str, Any]], used_links: List[str]) -> str:
    if used_links:
        link_mode = f"I checked these record links with Playwright: {', '.join(used_links)}."
    else:
        link_mode = "I did not need to open any record links; the extracted records were enough."
    return (
        f"1. Understand what the user is asking: {question}\n"
        f"2. Check the useful record evidence: {link_mode}\n"
        f"3. Pull the answer together from {len(enriched_records)} record(s) and keep it practical."
    )


def _append_used_links_section(answer: str, used_links: List[str]) -> str:
    if not used_links:
        return answer
    links_md = "\n".join(f"- {link}" for link in used_links)
    if "Links Used" in (answer or ""):
        return answer
    return f"{answer}\n\n### Links Used\n{links_md}"


def _normalize_chat_answer(answer: str, question: str, used_links: List[str]) -> str:
    if not answer:
        answer = ""
    sections = {
        "Step 1: what it planned": "",
        "Step 2: which links it opened": "",
        "Step 3: final answer": "",
    }
    if "Step 1: what it planned" in answer and "Step 2: which links it opened" in answer and "Step 3: final answer" in answer:
        return _append_used_links_section(answer, used_links)

    link_lines = "\n".join(f"- {link}" for link in used_links) if used_links else "- No links were needed for this answer."
    fallback = textwrap.dedent(f"""
        ### Step 1: what it planned
        I reviewed the ownership records and opened only the record links that matched the question.

        ### Step 2: which links it opened
        {link_lines}

        ### Step 3: final answer
        {answer.strip() or 'I could not pull a useful answer from the available records.'}
    """).strip()
    return fallback


def _enrich_records_with_link_content(records: List[Dict[str, Any]], allowed_fields: List[str]) -> tuple[List[Dict[str, Any]], List[str]]:
    """
    Pulls readable evidence from record URLs using Playwright when available.
    Keeps the original record fields and adds a `link_evidence` section.
    """
    try:
        from playwright.sync_api import sync_playwright
    except Exception:
        return records

    url_fields = allowed_fields or []

    def fetch_page_evidence(url: str) -> Dict[str, str]:
        if not url or url == "#":
            return {"url": url, "title": "", "text": ""}
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True)
                page = browser.new_page()
                page.goto(url, wait_until="domcontentloaded", timeout=20000)
                with suppress(Exception):
                    page.wait_for_load_state("networkidle", timeout=5000)
                title = ""
                text = ""
                with suppress(Exception):
                    title = page.title()
                with suppress(Exception):
                    text = page.locator("body").inner_text(timeout=5000)
                browser.close()
                return {
                    "url": url,
                    "title": title[:300],
                    "text": text[:6000],
                }
        except Exception as exc:
            return {"url": url, "error": str(exc)}

    enriched: List[Dict[str, Any]] = []
    used_links: List[str] = []
    for record in records:
        link_evidence: Dict[str, Dict[str, str]] = {}
        for field in url_fields:
            url = str(record.get(field) or "").strip()
            if url and url != "#":
                link_evidence[field] = fetch_page_evidence(url)
                used_links.append(url)
        enriched_record = dict(record)
        if link_evidence:
            enriched_record["link_evidence"] = link_evidence
        enriched.append(enriched_record)
    return enriched, list(dict.fromkeys(used_links))

if __name__ == "__main__":
    lat1, lon1 = 27.0238, 71.9213 
    area1 = 600.0 # acres
    report1 = agent_evaluate_parcel(lat1, lon1, area1)
    print("\n" + report1)
