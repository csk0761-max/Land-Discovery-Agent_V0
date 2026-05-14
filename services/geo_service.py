from typing import List, Optional

import revenue_tools
from auto_search_tools import _haversine, get_all_substations_in_area
from tools import get_gee_tile_url, get_layer_thumbnail_url, get_location_details, get_nearest_substation, get_region_slope


def get_layer_tile(layer_id: str, lat: float, lon: float, area_acres: float = 100):
    return get_gee_tile_url(layer_id, lat, lon, area_acres)


def get_layer_thumbnail(layer_id: str, lat: float, lon: float, area_acres: float = 100):
    return get_layer_thumbnail_url(layer_id, lat, lon, area_acres)


def get_substations(lat: float, lon: float, radius_m: int = 20000):
    try:
        subs = get_all_substations_in_area(lat, lon, radius_m)
        enriched = []
        for substation in subs:
            dist = _haversine(lat, lon, substation["lat"], substation["lon"])
            enriched.append(
                {
                    "name": substation["name"],
                    "lat": substation["lat"],
                    "lon": substation["lon"],
                    "distance_km": round(dist, 2),
                    "voltage": substation.get("voltage", ""),
                    "capacity_mw": substation.get("capacity_mw", 50),
                }
            )
        enriched.sort(key=lambda item: item["distance_km"])
        return enriched
    except Exception as e:
        print(f"GeoService Error (Substations): {e}")
        return [] # Return empty list on error to prevent API hang


def get_location(lat: float, lon: float):
    try:
        details = get_location_details(lat, lon)
        
        # Fetch technical data for the marker popup
        try:
            gss_dist = get_nearest_substation(lat, lon)
            details['nearest_gss_km'] = gss_dist
            
            slope = get_region_slope(lat, lon)
            details['avg_slope'] = slope
            
        except Exception as tech_err:
            print(f"GeoService Tech Fetch Warning: {tech_err}")
            
        return details
    except Exception as e:
        print(f"GeoService Error (Location): {e}")
        return {"full_address": "Service Temporarily Unavailable"}


def get_revenue_wms_config(state: str = "Rajasthan"):
    return revenue_tools.get_wms_config(state)


def get_plot_info(lat: float, lon: float, state: str = "Rajasthan"):
    return revenue_tools.get_plot_owner_info(lat, lon, state)


def get_polygon_ownership(
    lat: float,
    lon: float,
    area_acres: Optional[float] = None,
    state: str = "Rajasthan",
    polygon: Optional[List[List[float]]] = None,
    survey_numbers: Optional[List[str]] = None,
    admin_hierarchy: Optional[dict] = None,
):
    computed_area = area_acres if area_acres and area_acres > 0 else revenue_tools.estimate_polygon_area_acres(polygon or [])
    result = revenue_tools.get_polygon_owner_info(
        lat,
        lon,
        computed_area,
        state,
        survey_numbers=survey_numbers,
        admin_hierarchy=admin_hierarchy,
    )
    if computed_area:
        result["area_acres_estimate"] = computed_area
    return result


def get_chhattisgarh_admin_options(
    district_code: Optional[str] = None,
    tehsil_code: Optional[str] = None,
    ri_code: Optional[str] = None,
):
    return revenue_tools.get_chhattisgarh_admin_options(district_code, tehsil_code, ri_code)


def get_chhattisgarh_village_survey_numbers(
    district_code: str,
    tehsil_code: str,
    ri_code: str,
    village_code: str,
):
    return revenue_tools.get_chhattisgarh_village_survey_numbers(
        district_code,
        tehsil_code,
        ri_code,
        village_code,
    )


def get_gujarat_admin_options(
    district_code: Optional[str] = None,
    taluka_code: Optional[str] = None,
):
    return revenue_tools.get_gujarat_admin_options(district_code, taluka_code)
