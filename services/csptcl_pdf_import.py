from __future__ import annotations

import hashlib
import logging
import json
import os
import re
import base64
from dataclasses import asdict, dataclass
from typing import Dict, List, Optional, Tuple

import fitz  # PyMuPDF
import requests
from openai import OpenAI
from geopy.geocoders import Nominatim

import rag_manager


CG_DISTRICTS = [
    "Balod",
    "Baloda-Bazar",
    "Balrampur-Ramanujganj",
    "Bastar",
    "Bemetara",
    "Bijapur",
    "Bilaspur",
    "Dantewada",
    "Dhamtari",
    "Durg",
    "Gariaband",
    "Gaurela Pendra Marwahi",
    "Janjgir-Champa",
    "Jashpur",
    "Kabirdham",
    "Kanker",
    "Kondagaon",
    "Korba",
    "Koriya",
    "Mahasamund",
    "Mungeli",
    "Narayanpur",
    "Raigarh",
    "Raipur",
    "Rajnandgaon",
    "Sukma",
    "Surajpur",
    "Surguja",
]


@dataclass
class ImportedSubstation:
    gss_name: str
    district: str
    state: str
    year_of_submission: Optional[int]
    transformer_capacity_mva: Optional[float]
    latitude: Optional[float]
    longitude: Optional[float]
    source_url: str
    source_page: int
    raw_text: str


DISTRICT_CENTROIDS: Dict[str, Tuple[float, float]] = {
    "Raipur": (21.2514, 81.6296),
    "Durg": (21.1900, 81.2849),
    "Bilaspur": (22.0797, 82.1409),
    "Korba": (22.3594, 82.7501),
    "Raigarh": (21.8974, 83.3950),
    "Janjgir-Champa": (22.0096, 82.5770),
    "Mahasamund": (21.1077, 82.0958),
    "Rajnandgaon": (21.0971, 81.0302),
    "Bastar": (19.0910, 81.9568),
    "Dantewada": (18.9000, 81.3500),
    "Kanker": (20.2710, 81.4934),
    "Koriya": (23.1870, 82.3453),
    "Surguja": (23.8388, 83.5924),
    "Jashpur": (22.8872, 84.1386),
    "Kawardha": (22.0330, 81.2500),
    "Baloda-Bazar": (21.6573, 82.1603),
    "Balod": (20.7312, 81.2050),
    "Mungeli": (22.0630, 81.6830),
    "Bemetara": (21.7150, 81.5360),
    "Gariaband": (20.6350, 82.0620),
    "Kondagaon": (19.5925, 81.6640),
    "Bhilai": (21.2080, 81.3800),
}

client = OpenAI(api_key=os.environ.get("OPENAI_API_KEY"))
geocoder = Nominatim(user_agent="auxilium_grid_import")


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        parts = []
        for page in doc:
            parts.append(page.get_text("text"))
        return "\n".join(parts)


def _render_pdf_pages(pdf_bytes: bytes, max_pages: int = 2) -> List[bytes]:
    images: List[bytes] = []
    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        for i in range(min(max_pages, doc.page_count)):
            pix = doc[i].get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
            images.append(pix.tobytes("png"))
    return images


def _extract_rows_with_ai(pdf_text: str, source_label: str) -> List[Dict]:
    if not os.environ.get("OPENAI_API_KEY"):
        return []

    prompt = f"""
    You are a fast PDF extraction engine for Chhattisgarh power grid documents.
    Extract every substation row you can find from the text below and return ONLY valid JSON.

    Return a JSON array of objects with this exact schema:
    [
      {{
        "gss_name": "substation name",
        "district": "district name if known, otherwise Chhattisgarh",
        "state": "Chhattisgarh",
        "year_of_submission": 0,
        "transformer_capacity_mva": 0.0,
        "raw_text": "original row snippet"
      }}
    ]

    Rules:
    - Only include substations from the text.
    - If a field is unknown, use null for numbers or empty string for text.
    - Keep names concise and do not invent extra substations.
    - If the document has repeated headings, ignore them.
    - Focus on 132 kV, 220 kV, and 400 kV substation entries.
    - Do not wrap the JSON in markdown fences.

    Source: {source_label}

    Text:
    {pdf_text[:30000]}
    """

    response = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": prompt}],
    )
    content = (response.choices[0].message.content or "").strip()
    if content.startswith("```json"):
        content = content[7:]
    if content.startswith("```"):
        content = content[3:]
    if content.endswith("```"):
        content = content[:-3]
    parsed = json.loads(content.strip())
    if isinstance(parsed, dict):
        parsed = [parsed]
    cleaned: List[Dict] = []
    for row in parsed:
        if not isinstance(row, dict):
            continue
        cleaned.append({
            "gss_name": str(row.get("gss_name") or "").strip(),
            "district": str(row.get("district") or "Chhattisgarh").strip(),
            "state": str(row.get("state") or "Chhattisgarh").strip(),
            "year_of_submission": row.get("year_of_submission"),
            "transformer_capacity_mva": row.get("transformer_capacity_mva"),
            "raw_text": str(row.get("raw_text") or "").strip(),
        })
    return cleaned


def _extract_rows_with_ai_from_images(page_images: List[bytes], source_label: str) -> List[Dict]:
    if not os.environ.get("OPENAI_API_KEY") or not page_images:
        return []

    content = [
        {
            "type": "text",
            "text": (
                "You are extracting substation locations from a scanned table image. "
                "Return ONLY valid JSON array objects with fields: gss_name, region, state, latitude, longitude, raw_text. "
                "If coordinates are not visible, use null. If only region or city is visible, preserve it in gss_name/raw_text."
            ),
        }
    ]
    for image_bytes in page_images:
        content.append(
            {
                "type": "image_url",
                "image_url": {
                    "url": f"data:image/png;base64,{base64.b64encode(image_bytes).decode('ascii')}"
                },
            }
        )

    response = client.chat.completions.create(
        model="gpt-4o-mini",
        messages=[{"role": "user", "content": content}],
    )
    content_text = (response.choices[0].message.content or "").strip()
    if content_text.startswith("```json"):
        content_text = content_text[7:]
    if content_text.startswith("```"):
        content_text = content_text[3:]
    if content_text.endswith("```"):
        content_text = content_text[:-3]
    parsed = json.loads(content_text.strip())
    if isinstance(parsed, dict):
        parsed = [parsed]
    cleaned = []
    for row in parsed:
        if isinstance(row, dict) and row.get("gss_name"):
            cleaned.append({
                "gss_name": str(row.get("gss_name")).strip(),
                "district": str(row.get("region") or row.get("district") or "India").strip(),
                "state": str(row.get("state") or "India").strip(),
                "latitude": row.get("latitude"),
                "longitude": row.get("longitude"),
                "raw_text": str(row.get("raw_text") or "").strip(),
            })
    return cleaned


def _geocode_name(name: str, region: str = "") -> Tuple[Optional[float], Optional[float]]:
    query = f"{name}, {region}, India".strip(", ")
    try:
        loc = geocoder.geocode(query, timeout=10)
        if loc:
            return float(loc.latitude), float(loc.longitude)
    except Exception:
        pass
    return None, None


def _normalize_text(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _longest_district_suffix(text: str) -> Optional[str]:
    lowered = text.lower().strip()
    for district in sorted(CG_DISTRICTS, key=len, reverse=True):
        if lowered.endswith(district.lower()):
            return district
    return None


def _parse_capacity(raw: str) -> Optional[float]:
    match = re.search(r"(\d+(?:\.\d+)?)\s*x?\s*(\d+(?:\.\d+)?)\s*mva", raw, re.IGNORECASE)
    if match:
        count = float(match.group(1))
        unit = float(match.group(2))
        return round(count * unit, 2)
    match = re.search(r"(\d+(?:\.\d+)?)\s*mva", raw, re.IGNORECASE)
    if match:
        return float(match.group(1))
    return None


def _extract_name_and_district(body: str) -> Tuple[str, str]:
    body = _normalize_text(body)
    district = _longest_district_suffix(body) or "Chhattisgarh"
    if district != "Chhattisgarh":
        name_part = body[: -len(district)].strip()
    else:
        name_part = body
    name_part = re.sub(r"\b(19|20)\d{2}$", "", name_part).strip()
    name_part = re.sub(r"\s{2,}", " ", name_part)
    return name_part, district


def _parse_rows_from_text(text: str, source_url: str) -> List[ImportedSubstation]:
    rows: List[ImportedSubstation] = []
    seen: set[Tuple[str, str]] = set()
    for line in text.splitlines():
        cleaned = _normalize_text(line)
        if not cleaned:
            continue
        if "MVA" in cleaned.upper():
            continue
        if not re.search(r"\b(?:132|220|400)\s*KV\b", cleaned, re.IGNORECASE):
            continue
        if not re.search(r"S/S|Substation|S\/S|S S", cleaned, re.IGNORECASE):
            continue
        year_match = re.search(r"(19|20)\d{2}$", cleaned)
        year = int(year_match.group(0)) if year_match else None
        body = cleaned[: year_match.start()].strip() if year_match else cleaned
        body = re.sub(r"^\d{1,3}\s+", "", body).strip()
        capacity = _parse_capacity(body)
        name, district = _extract_name_and_district(body)
        if not name:
            continue
        key = (name.lower(), district.lower())
        if key in seen:
            continue
        seen.add(key)
        rows.append(
            ImportedSubstation(
                gss_name=name,
                district=district,
                state="Chhattisgarh",
                year_of_submission=year,
                transformer_capacity_mva=capacity,
                latitude=None,
                longitude=None,
                source_url=source_url,
                source_page=0,
                raw_text=cleaned,
            )
        )
    return rows


def import_csptcl_existing_substations_pdf(pdf_url: str) -> Dict:
    try:
        response = requests.get(pdf_url, timeout=60)
        response.raise_for_status()
        pdf_bytes = response.content
        text = _extract_pdf_text(pdf_bytes)
        imported = _extract_rows_with_ai(text, pdf_url) or [
            asdict(item) for item in _parse_rows_from_text(text, pdf_url)
        ]
        if not imported:
            return {"success": False, "error": "No substation rows could be parsed from the PDF."}

        records: List[Dict] = []
        for item in imported:
            district = str(item.get("district") or "Chhattisgarh")
            gss_name = str(item.get("gss_name") or "").strip()
            if not gss_name:
                continue
            lat, lon = DISTRICT_CENTROIDS.get(district, (21.25, 82.0))
            record = {
                "gss_name": gss_name,
                "district": district,
                "state": str(item.get("state") or "Chhattisgarh"),
                "year_of_submission": item.get("year_of_submission"),
                "capacity_mw": item.get("transformer_capacity_mva"),
                "transformer_capacity_mva": item.get("transformer_capacity_mva"),
                "latitude": lat,
                "longitude": lon,
                "source_url": pdf_url,
                "source_page": 0,
                "raw_text": item.get("raw_text") or "",
                "portal": "CSPTCL PDF",
            }
            records.append(record)

        rag_manager.add_structured_gss_data_bulk(records)

        report_id = hashlib.sha1(pdf_url.encode("utf-8")).hexdigest()[:10]
        return {
            "success": True,
            "imported_count": len(records),
            "records": records,
            "source_url": pdf_url,
            "report_id": report_id,
        }
    except Exception as exc:
        logging.exception("Failed to import CSPTCL PDF")
        return {"success": False, "error": str(exc)}


def import_csptcl_existing_substations_pdf_bytes(pdf_bytes: bytes, source_name: str = "uploaded.pdf") -> Dict:
    try:
        text = _extract_pdf_text(pdf_bytes)
        imported = _extract_rows_with_ai(text, source_name) or [
            asdict(item) for item in _parse_rows_from_text(text, source_name)
        ]
        if not imported:
            return {"success": False, "error": "No substation rows could be parsed from the uploaded PDF."}

        records: List[Dict] = []
        for item in imported:
            district = str(item.get("district") or "Chhattisgarh")
            gss_name = str(item.get("gss_name") or "").strip()
            if not gss_name:
                continue
            lat, lon = DISTRICT_CENTROIDS.get(district, (21.25, 82.0))
            record = {
                "gss_name": gss_name,
                "district": district,
                "state": str(item.get("state") or "Chhattisgarh"),
                "year_of_submission": item.get("year_of_submission"),
                "capacity_mw": item.get("transformer_capacity_mva"),
                "transformer_capacity_mva": item.get("transformer_capacity_mva"),
                "latitude": lat,
                "longitude": lon,
                "source_url": source_name,
                "source_page": 0,
                "raw_text": item.get("raw_text") or "",
                "portal": "CSPTCL PDF Upload",
            }
            records.append(record)

        rag_manager.add_structured_gss_data_bulk(records)

        report_id = hashlib.sha1(source_name.encode("utf-8")).hexdigest()[:10]
        return {
            "success": True,
            "imported_count": len(records),
            "records": records,
            "source_url": source_name,
            "report_id": report_id,
        }
    except Exception as exc:
        logging.exception("Failed to import uploaded CSPTCL PDF")
        return {"success": False, "error": str(exc)}


def import_grid_locations_pdf_bytes(pdf_bytes: bytes, source_name: str = "uploaded.pdf") -> Dict:
    try:
        text = _extract_pdf_text(pdf_bytes)
        imported = []
        if text.strip():
            imported = _extract_rows_with_ai(text, source_name)
        if not imported:
            images = _render_pdf_pages(pdf_bytes, max_pages=2)
            imported = _extract_rows_with_ai_from_images(images, source_name)
        if not imported:
            imported = [asdict(item) for item in _parse_rows_from_text(text, source_name)]
        if not imported:
            return {"success": False, "error": "No grid locations could be extracted from the PDF."}

        records: List[Dict] = []
        for item in imported:
            gss_name = str(item.get("gss_name") or "").strip()
            if not gss_name:
                continue
            region = str(item.get("district") or item.get("region") or "India").strip()
            lat = item.get("latitude")
            lon = item.get("longitude")
            if lat is None or lon is None:
                lat, lon = _geocode_name(gss_name, region)
            if lat is None or lon is None:
                lat, lon = 22.0, 79.0
            record = {
                "gss_name": gss_name,
                "district": region,
                "state": str(item.get("state") or "India"),
                "latitude": lat,
                "longitude": lon,
                "capacity_mw": None,
                "evacuation_voltage_kv": None,
                "source_url": source_name,
                "raw_text": item.get("raw_text") or "",
                "portal": "Generic Grid PDF Upload",
            }
            records.append(record)

        rag_manager.add_structured_gss_data_bulk(records)
        return {
            "success": True,
            "imported_count": len(records),
            "records": records,
            "source_url": source_name,
        }
    except Exception as exc:
        logging.exception("Failed to import generic grid PDF")
        return {"success": False, "error": str(exc)}
