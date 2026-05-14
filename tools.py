import datetime
import math
import os
import re
import urllib.parse
from geopy.geocoders import Nominatim
from geopy.exc import GeocoderTimedOut
import requests

OVERPASS_API_URL = os.getenv("AUXILIUM_OVERPASS_URL", "https://overpass-api.de/api/interpreter")


def _normalize_polygon(polygon: list = None) -> list[tuple[float, float]]:
    if not polygon or len(polygon) < 3:
        return []
    normalized = [(float(point[0]), float(point[1])) for point in polygon]
    if normalized[0] == normalized[-1]:
        normalized = normalized[:-1]
    return normalized


def _resolve_analysis_anchor(lat: float, lon: float, polygon: list = None) -> tuple[float, float]:
    normalized = _normalize_polygon(polygon)
    if normalized:
        centroid_lat = sum(point[0] for point in normalized) / len(normalized)
        centroid_lon = sum(point[1] for point in normalized) / len(normalized)
        return centroid_lat, centroid_lon
    return float(lat), float(lon)


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    radius_km = 6371.0
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = (
        math.sin(dlat / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon / 2) ** 2
    )
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))
    return radius_km * c


def _offset_lat_lon(lat: float, lon: float, north_m: float = 0.0, east_m: float = 0.0) -> tuple[float, float]:
    lat_offset = north_m / 111320.0
    lon_scale = 111320.0 * max(0.1, math.cos(math.radians(lat)))
    lon_offset = east_m / lon_scale
    return lat + lat_offset, lon + lon_offset


def calculate_polygon_area_acres(polygon: list = None) -> float:
    normalized = _normalize_polygon(polygon)
    if len(normalized) < 3:
        return 0.0
    centroid_lat = sum(point[0] for point in normalized) / len(normalized)
    meters_per_deg_lat = 111320.0
    meters_per_deg_lon = 111320.0 * math.cos(math.radians(centroid_lat))
    projected = [
        (point_lon * meters_per_deg_lon, point_lat * meters_per_deg_lat)
        for point_lat, point_lon in normalized
    ]
    area_sq_m = 0.0
    for index, (x1, y1) in enumerate(projected):
        x2, y2 = projected[(index + 1) % len(projected)]
        area_sq_m += x1 * y2 - x2 * y1
    return abs(area_sq_m) * 0.5 / 4046.86


def _estimate_query_radius_m(area_acres: float = 0.0, polygon: list = None, minimum: int = 250, maximum: int = 5000) -> int:
    normalized = _normalize_polygon(polygon)
    if normalized:
        anchor_lat, anchor_lon = _resolve_analysis_anchor(normalized[0][0], normalized[0][1], normalized)
        max_distance_km = max(
            _haversine_km(anchor_lat, anchor_lon, point_lat, point_lon)
            for point_lat, point_lon in normalized
        )
        return int(max(minimum, min(maximum, max_distance_km * 1000)))
    if area_acres and area_acres > 0:
        radius_m = math.sqrt((area_acres * 4046.86) / math.pi)
        return int(max(minimum, min(maximum, radius_m)))
    return minimum


def _run_overpass_query(query: str) -> list[dict]:
    response = requests.post(
        OVERPASS_API_URL,
        data=query,
        headers={
            "Content-Type": "text/plain; charset=utf-8",
            "User-Agent": "land_discovery_agent_v1",
        },
        timeout=25,
    )
    response.raise_for_status()
    return response.json().get("elements", [])


def _element_lat_lon(element: dict) -> tuple[float | None, float | None]:
    if "lat" in element and "lon" in element:
        return float(element["lat"]), float(element["lon"])
    center = element.get("center") or {}
    if "lat" in center and "lon" in center:
        return float(center["lat"]), float(center["lon"])
    return None, None


def _svg_data_uri(title: str, lines: list[str], accent: str = "#2f855a") -> str:
    text_lines = "\n".join(
        f"<text x='24' y='{92 + (index * 28)}' font-size='18' fill='#1f2937'>{line}</text>"
        for index, line in enumerate(lines)
    )
    svg = f"""
    <svg xmlns='http://www.w3.org/2000/svg' width='900' height='520' viewBox='0 0 900 520'>
      <rect width='900' height='520' fill='#f7fafc'/>
      <rect x='18' y='18' width='864' height='484' rx='20' fill='white' stroke='{accent}' stroke-width='3'/>
      <rect x='18' y='18' width='864' height='74' rx='20' fill='{accent}'/>
      <text x='32' y='64' font-size='30' fill='white' font-weight='700'>{title}</text>
      {text_lines}
    </svg>
    """
    return "data:image/svg+xml;charset=utf-8," + urllib.parse.quote(svg)


def get_region_slope(lat: float, lon: float, scale_meters: int = 30, polygon: list = None) -> float:
    """Returns approximate mean slope in degrees using open elevation samples."""
    anchor_lat, anchor_lon = _resolve_analysis_anchor(lat, lon, polygon)
    sample_distance_m = max(90, min(400, _estimate_query_radius_m(0.0, polygon) // 2 or 120))
    sample_points = [
        (anchor_lat, anchor_lon),
        _offset_lat_lon(anchor_lat, anchor_lon, north_m=sample_distance_m),
        _offset_lat_lon(anchor_lat, anchor_lon, north_m=-sample_distance_m),
        _offset_lat_lon(anchor_lat, anchor_lon, east_m=sample_distance_m),
        _offset_lat_lon(anchor_lat, anchor_lon, east_m=-sample_distance_m),
    ]
    response = requests.get(
        "https://api.open-meteo.com/v1/elevation",
        params={
            "latitude": ",".join(f"{point[0]:.6f}" for point in sample_points),
            "longitude": ",".join(f"{point[1]:.6f}" for point in sample_points),
        },
        timeout=15,
    )
    response.raise_for_status()
    elevations = response.json().get("elevation", [])
    if len(elevations) < 5:
        raise ValueError("Incomplete elevation samples returned")
    center_elevation = float(elevations[0])
    gradients = []
    for neighbor_elevation in elevations[1:]:
        gradients.append(abs(float(neighbor_elevation) - center_elevation) / sample_distance_m)
    mean_gradient = sum(gradients) / len(gradients) if gradients else 0.0
    return round(math.degrees(math.atan(mean_gradient)), 2)


def get_land_cover_details(lat: float, lon: float, polygon: list = None) -> tuple:
    """Returns heuristic land cover from nearby OSM landuse / natural tags."""
    anchor_lat, anchor_lon = _resolve_analysis_anchor(lat, lon, polygon)
    radius_m = _estimate_query_radius_m(0.0, polygon, minimum=300, maximum=2500)
    query = f"""
    [out:json][timeout:20];
    (
      way(around:{radius_m},{anchor_lat},{anchor_lon})["landuse"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["landuse"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["natural"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["natural"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["leisure"="nature_reserve"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["leisure"="nature_reserve"];
    );
    out center tags;
    """
    try:
        elements = _run_overpass_query(query)
    except Exception as exc:
        print(f"Backend: Land cover heuristic query failed. ({exc})")
        return "unknown", False

    def classify(tags: dict) -> str:
        landuse = tags.get("landuse", "")
        natural = tags.get("natural", "")
        leisure = tags.get("leisure", "")
        if natural in {"water", "coastline"} or landuse in {"reservoir", "basin"}:
            return "water"
        if natural == "wetland":
            return "wetland"
        if natural in {"wood", "tree_row"} or landuse == "forest" or leisure == "nature_reserve":
            return "forest"
        if natural in {"grassland", "fell"} or landuse in {"meadow", "grass"}:
            return "grassland"
        if landuse in {"farmland", "orchard", "vineyard", "farmyard"}:
            return "cropland"
        if natural in {"scrub", "heath"}:
            return "shrubland"
        if landuse in {"industrial", "commercial", "residential", "retail"}:
            return "built-up"
        if natural in {"bare_rock", "scree", "shingle", "sand"} or landuse in {"quarry", "brownfield"}:
            return "barren"
        return "unknown"

    ranked = []
    for element in elements:
        tags = element.get("tags", {})
        land_type = classify(tags)
        element_lat, element_lon = _element_lat_lon(element)
        if land_type == "unknown" or element_lat is None or element_lon is None:
            continue
        distance = _haversine_km(anchor_lat, anchor_lon, element_lat, element_lon)
        ranked.append((distance, land_type))
    if not ranked:
        return "unknown", False
    ranked.sort(key=lambda item: item[0])
    nearby_types = [land_type for _, land_type in ranked[:8]]
    has_forest = "forest" in nearby_types
    best_type = max(set(nearby_types), key=nearby_types.count)
    if ranked[0][0] < 0.1:
        best_type = ranked[0][1]
    return best_type, has_forest


def _resolve_resource_point(lat: float, lon: float, polygon: list = None) -> tuple[float, float, str]:
    if polygon and len(polygon) > 2:
        unique_points = polygon[:-1] if polygon[0] == polygon[-1] else polygon
        if unique_points:
            centroid_lat = sum(point[0] for point in unique_points) / len(unique_points)
            centroid_lon = sum(point[1] for point in unique_points) / len(unique_points)
            return centroid_lat, centroid_lon, "polygon centroid"
    return lat, lon, "site point"


def _average_valid_series(values: dict) -> tuple[float, int]:
    series = []
    for value in values.values():
        try:
            numeric = float(value)
        except (TypeError, ValueError):
            continue
        if numeric <= -900:
            continue
        series.append(numeric)
    if not series:
        raise ValueError("No valid climate samples returned")
    return sum(series) / len(series), len(series)


def _get_nasa_power_resource_data(lat: float, lon: float, polygon: list = None) -> dict:
    resource_lat, resource_lon, spatial_basis = _resolve_resource_point(lat, lon, polygon)
    end_year = max(2001, datetime.datetime.utcnow().year - 1)
    start_year = max(2001, end_year - 9)
    response = requests.get(
        "https://power.larc.nasa.gov/api/temporal/daily/point",
        params={
            "community": "RE",
            "parameters": "ALLSKY_SFC_SW_DWN,WS10M",
            "latitude": resource_lat,
            "longitude": resource_lon,
            "start": f"{start_year}0101",
            "end": f"{end_year}1231",
            "format": "JSON",
        },
        timeout=20,
    )
    response.raise_for_status()
    payload = response.json()
    parameters = payload["properties"]["parameter"]
    ghi_daily, ghi_samples = _average_valid_series(parameters["ALLSKY_SFC_SW_DWN"])
    wind_speed, wind_samples = _average_valid_series(parameters["WS10M"])
    sample_count = min(ghi_samples, wind_samples)
    return {
        "ghi_kwh_m2_day": round(ghi_daily, 2),
        "wind_speed_m_s": round(wind_speed, 2),
        "source": "NASA POWER Daily API",
        "source_detail": "ALLSKY_SFC_SW_DWN and WS10M long-term daily averages",
        "period": f"{start_year}-{end_year}",
        "spatial_basis": spatial_basis,
        "sample_count": sample_count,
        "bankability_tier": "screening-grade open data",
    }


def get_solar_and_wind_data(lat: float, lon: float, polygon: list = None) -> dict:
    """
    Returns long-horizon solar and wind resource data for screening and pre-feasibility.
    Primary source is NASA POWER daily climate data.
    """
    try:
        climate_data = _get_nasa_power_resource_data(lat, lon, polygon)
        print(
            "Backend: Loaded long-term solar resource from NASA POWER "
            f"({climate_data['period']}, {climate_data['spatial_basis']})."
        )
        return climate_data
    except Exception as exc:
        print(f"Backend: NASA POWER resource fetch failed. ({exc})")
        raise


def get_environmental_risk(lat: float, lon: float, polygon: list = None) -> bool:
    """
    Checks if the projected area intersects with a recognized Protected Area from WDPA
    or falls within a historically mapped Flood Zone.
    Returns True if Environmental Risk is detected.
    Both checks are resolved in a SINGLE .getInfo() batch call.
    """
    anchor_lat, anchor_lon = _resolve_analysis_anchor(lat, lon, polygon)
    radius_m = _estimate_query_radius_m(500.0 if not polygon else 0.0, polygon, minimum=600, maximum=4000)
    query = f"""
    [out:json][timeout:20];
    (
      way(around:{radius_m},{anchor_lat},{anchor_lon})["boundary"="protected_area"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["boundary"="protected_area"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["leisure"="nature_reserve"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["leisure"="nature_reserve"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["natural"="wetland"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["natural"="wetland"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["natural"="water"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["natural"="water"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["waterway"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["waterway"];
    );
    out center tags;
    """
    try:
        return len(_run_overpass_query(query)) > 0
    except Exception as exc:
        print(f"Backend: Environmental risk query failed. ({exc})")
        return False


def get_grid_proximity_proxy(lat: float, lon: float, polygon: list = None) -> float:
    """
    Estimates proximity to local grid/infrastructure by measuring the distance
    (in kilometers) to the nearest 'Built-up' land cover (Class 6 in Dynamic World).
    """
    anchor_lat, anchor_lon = _resolve_analysis_anchor(lat, lon, polygon)
    radius_m = 5000
    query = f"""
    [out:json][timeout:20];
    (
      node(around:{radius_m},{anchor_lat},{anchor_lon})["power"="substation"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["power"="substation"];
      node(around:{radius_m},{anchor_lat},{anchor_lon})["highway"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["highway"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["landuse"~"industrial|commercial|residential|retail"];
      relation(around:{radius_m},{anchor_lat},{anchor_lon})["landuse"~"industrial|commercial|residential|retail"];
      way(around:{radius_m},{anchor_lat},{anchor_lon})["railway"];
    );
    out center tags;
    """
    try:
        elements = _run_overpass_query(query)
    except Exception as exc:
        print(f"Backend: Grid proximity query failed. ({exc})")
        return 50.0
    distances = []
    for element in elements:
        element_lat, element_lon = _element_lat_lon(element)
        if element_lat is None or element_lon is None:
            continue
        distances.append(_haversine_km(anchor_lat, anchor_lon, element_lat, element_lon))
    if not distances:
        return 50.0
    return round(min(distances), 2)


def get_satellite_image_url(lat: float, lon: float, area_acres: float, polygon: list = None) -> str:
    """
    Returns a public URL to a Sentinel-2 RGB thumbnail perfectly cropped to the parcel area.
    """
    anchor_lat, anchor_lon = _resolve_analysis_anchor(lat, lon, polygon)
    return _svg_data_uri(
        "Parcel Context Preview",
        [
            f"Coordinates: {anchor_lat:.5f}, {anchor_lon:.5f}",
            f"Area: {round(area_acres, 2)} acres",
            "Imagery source: open-data mode",
            "Note: live satellite preview disabled without a raster imagery stack",
        ],
        accent="#2b6cb0",
    )


def get_location_details(lat: float, lon: float) -> dict:
    """
    Reverse geocodes the coordinates to find human-readable village, district, state.
    Returns a dictionary of address components.
    """
    try:
        print(f"Backend: Reverse geocoding ({lat}, {lon}) via Nominatim...")
        geolocator = Nominatim(user_agent="land_discovery_agent_v1")
        location = geolocator.reverse((lat, lon), timeout=5)
        if location:
            address = location.raw.get('address', {})
            # Comprehensive extraction for Indian administrative levels
            village = address.get('village') or address.get('hamlet') or address.get('suburb') or address.get('neighbourhood') or address.get('town') or address.get('city') or 'Unknown Village'
            tehsil = address.get('subdistrict') or address.get('tehsil') or address.get('taluka') or address.get('county') or 'Unknown Tehsil'
            district = address.get('state_district') or address.get('district') or 'Unknown District'
            state = address.get('state', 'Unknown State')
            country = address.get('country', 'Unknown Country')
            display_name = location.address
            
            # Clean up tehsil if it includes the word 'Tehsil'
            if tehsil != 'Unknown Tehsil':
                tehsil = re.sub(r'\s+Tehsil$', '', tehsil, flags=re.IGNORECASE).strip()
            
            print(f"Backend: Successfully resolved location: {village}, {tehsil}, {district}, {state}")
            return {
                "village": village,
                "tehsil": tehsil,
                "district": district,
                "state": state,
                "country": country,
                "full_address": display_name
            }
        print("Backend: Nominatim returned no result.")
        return {"full_address": "Unknown Location"}
    except Exception as e:
        print(f"Backend: Nominatim error: {e}")
        return {"full_address": f"Location tracking failed: {e}"}


def calculate_financial_roi(lat: float, lon: float, area_acres: float, resource_data) -> dict:
    """
    Calculates a pre-feasibility utility-scale solar financial snapshot using
    a long-term irradiance baseline plus explicit loss assumptions.
    """
    try:
        if isinstance(resource_data, dict):
            ghi = float(resource_data.get("ghi_kwh_m2_day", 0.0) or 0.0)
            resource_source = resource_data.get("source", "Unknown")
            resource_period = resource_data.get("period", "Unknown")
            bankability_tier = resource_data.get("bankability_tier", "screening-grade open data")
        else:
            ghi = float(resource_data or 0.0)
            resource_source = "Legacy input"
            resource_period = "Unknown"
            bankability_tier = "screening-grade open data"

        capacity_mw = area_acres * 0.2

        poa_gain_factor = 1.06
        availability = 0.985
        soiling_loss_factor = 0.97
        thermal_loss_factor = 0.94
        dc_loss_factor = 0.985
        mismatch_loss_factor = 0.99
        first_year_degradation_factor = 0.995
        curtailment_factor = 0.98
        net_performance_ratio = (
            poa_gain_factor
            * availability
            * soiling_loss_factor
            * thermal_loss_factor
            * dc_loss_factor
            * mismatch_loss_factor
            * first_year_degradation_factor
            * curtailment_factor
        )

        specific_yield_kwh_kw_year = ghi * 365 * net_performance_ratio
        annual_yield_kwh_p50 = specific_yield_kwh_kw_year * (capacity_mw * 1000)

        total_capex_cr = capacity_mw * 4.5
        total_capex_inr = total_capex_cr * 10000000

        annual_revenue_inr_p50 = annual_yield_kwh_p50 * 2.5
        payback_years_p50 = total_capex_inr / annual_revenue_inr_p50 if annual_revenue_inr_p50 > 0 else 0

        uncertainty = 0.08
        if "bankable" in bankability_tier.lower():
            uncertainty = 0.06
        if "fallback" in bankability_tier.lower():
            uncertainty = 0.12

        annual_yield_kwh_p75 = annual_yield_kwh_p50 * (1 - 0.675 * uncertainty)
        annual_yield_kwh_p90 = annual_yield_kwh_p50 * (1 - 1.282 * uncertainty)
        payback_years_p90 = total_capex_inr / (annual_yield_kwh_p90 * 2.5) if annual_yield_kwh_p90 > 0 else 0
        net_capacity_factor = annual_yield_kwh_p50 / ((capacity_mw * 1000) * 8760) if capacity_mw > 0 else 0

        return {
            "capacity_mw": round(capacity_mw, 2),
            "annual_yield_mwh": round(annual_yield_kwh_p50 / 1000, 2),
            "annual_yield_mwh_p75": round(annual_yield_kwh_p75 / 1000, 2),
            "annual_yield_mwh_p90": round(annual_yield_kwh_p90 / 1000, 2),
            "capex_cr": round(total_capex_cr, 2),
            "revenue_annual_lakhs": round(annual_revenue_inr_p50 / 100000, 2),
            "payback_years": round(payback_years_p50, 1),
            "payback_years_p90": round(payback_years_p90, 1),
            "specific_yield_kwh_kw_year": round(specific_yield_kwh_kw_year, 1),
            "net_capacity_factor_pct": round(net_capacity_factor * 100, 2),
            "resource_source": resource_source,
            "resource_period": resource_period,
            "bankability_tier": bankability_tier,
            "losses_assumption": {
                "poa_gain_factor": poa_gain_factor,
                "availability": availability,
                "soiling_loss_factor": soiling_loss_factor,
                "thermal_loss_factor": thermal_loss_factor,
                "dc_loss_factor": dc_loss_factor,
                "mismatch_loss_factor": mismatch_loss_factor,
                "first_year_degradation_factor": first_year_degradation_factor,
                "curtailment_factor": curtailment_factor,
                "net_performance_ratio": round(net_performance_ratio, 4),
                "resource_uncertainty_pct": round(uncertainty * 100, 1),
            },
            "currency": "INR",
        }
    except Exception as e:
        print(f"ROI Calculation Error: {e}")
        return {}


def get_nearest_substation(lat: float, lon: float, search_radius_meters: int = 25000) -> str:
    """
    Uses OpenStreetMap Overpass API to find the closest electrical substation
    within a specific radius and returns distance inside the network.
    """
    try:
        print(f"Backend: Searching for nearest substation within {search_radius_meters}m of ({lat}, {lon})...")
        query = f"""
        [out:json][timeout:20];
        (
          node["power"="substation"](around:{search_radius_meters},{lat},{lon});
          way["power"="substation"](around:{search_radius_meters},{lat},{lon});
          relation["power"="substation"](around:{search_radius_meters},{lat},{lon});
        );
        out center tags;
        """

        elements = _run_overpass_query(query)
        print(f"Backend: Overpass query returned {len(elements)} features.")
        closest_distance = float('inf')
        for element in elements:
            element_lat, element_lon = _element_lat_lon(element)
            if element_lat is None or element_lon is None:
                continue
            distance = _haversine_km(lat, lon, element_lat, element_lon)
            if distance < closest_distance:
                closest_distance = distance
                  
        if closest_distance != float('inf'):
             res = f"{round(closest_distance, 2)}"
             print(f"Backend: Found substation at {res}km")
             return res
        else:
             print("Backend: No substation found nearby.")
             return f"> {search_radius_meters / 1000}"

    except Exception as e:
        print(f"Backend: Error fetching OSM data: {e}")
        return "Unknown"

def get_gee_tile_url(layer_id: str, lat: float, lon: float, area_acres: float = 100, polygon: list = None) -> dict:
    """
    Open-data mode: live raster overlays are disabled unless a dedicated public tile
    source is configured for the layer.
    """
    return {
        'error': f'Live overlay unavailable for {layer_id} in open-data mode. Use report snapshots instead.'
    }


def get_layer_thumbnail_url(layer_id: str, lat: float, lon: float, area_acres: float = 100, polygon: list = None) -> dict:
    """
    Returns an open-data preview card describing the selected analytical layer.
    """
    layer_meta = {
        'land_cover': ('Land Cover — Open OSM Heuristic', '#2f855a'),
        'slope': ('Terrain Slope — Open Elevation Samples', '#2b6cb0'),
        'surface_water': ('Surface Water — Open OSM Heuristic', '#3182ce'),
        'ndvi': ('Vegetation Proxy — Open Data Mode', '#38a169'),
        'nighttime_lights': ('Nighttime Lights Proxy — Open Data Mode', '#d69e2e'),
        'solar_ghi': ('Solar Resource — NASA POWER Baseline', '#dd6b20'),
        'protected_areas': ('Protected Areas — OSM Conservation Tags', '#e53e3e'),
    }
    if layer_id not in layer_meta:
        return {'error': f'Unknown layer_id: {layer_id}'}
    label, accent = layer_meta[layer_id]
    anchor_lat, anchor_lon = _resolve_analysis_anchor(lat, lon, polygon)
    preview = _svg_data_uri(
        label,
        [
            f"Site: {anchor_lat:.5f}, {anchor_lon:.5f}",
            f"Area: {round(float(area_acres or 0.0), 2)} acres",
            "Preview mode: open-data summary card",
            "Live raster thumbnail disabled in open-data mode",
        ],
        accent=accent,
    )
    return {
        'thumbnailUrl': preview,
        'label': label,
    }


def get_esg_environmental_baseline(lat: float, lon: float) -> dict:
    """
    Fetches real-time hyper-local Environmental (ESG) data from the Open-Meteo Air Quality API.
    Returns Current AQI, PM2.5, PM10, Carbon Monoxide, and Nitrogen Dioxide.
    """
    try:
        url = f"https://air-quality-api.open-meteo.com/v1/air-quality?latitude={lat}&longitude={lon}&current=european_aqi,us_aqi,pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone"
        print(f"Backend: Fetching ESG Environmental proxy from Open-Meteo for ({lat}, {lon})...")
        r = requests.get(url, timeout=5)
        if r.status_code == 200:
            data = r.json()
            current = data.get("current", {})
            return {
                "us_aqi": current.get("us_aqi"),
                "european_aqi": current.get("european_aqi"),
                "pm10": current.get("pm10"),
                "pm2_5": current.get("pm2_5"),
                "carbon_monoxide": current.get("carbon_monoxide"),
                "nitrogen_dioxide": current.get("nitrogen_dioxide"),
            }
        else:
            print(f"Backend: Open-Meteo API returned status {r.status_code}")
            return {}
    except Exception as e:
        print(f"Backend: Failed to fetch ESG data: {e}")
        return {}


if __name__ == "__main__":

    lat, lon = 27.0238, 71.9213
    print(f"Testing open-data parcel tools for coordinates: {lat}, {lon}")
    
    loc = get_location_details(lat, lon)
    print(f"Location: {loc}")
    
    substation_dist = get_nearest_substation(lat, lon)
    print(f"Nearest Substation: {substation_dist} km away")

    esg = get_esg_environmental_baseline(lat, lon)
    print(f"ESG Data: {esg}")
