from __future__ import annotations

import hashlib
import io
import logging
import os
import re
from dataclasses import dataclass, asdict
from pathlib import Path
from typing import Dict, List, Optional, Set
from urllib.parse import urljoin, urlparse

import fitz  # PyMuPDF


OUTPUT_DIR = Path(os.environ.get("PORTAL_SCRAPE_OUTPUT_DIR", "/private/tmp/land_discovery_portal_scrapes"))
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


@dataclass
class PortalDocument:
    title: str
    url: str
    source_page: str
    kind: str
    text: str


def _normalize_url(base_url: str, href: str) -> str:
    return urljoin(base_url, href)


def _same_domain(url: str, domain: str) -> bool:
    try:
        return urlparse(url).netloc.endswith(domain)
    except Exception:
        return False


def _slug(value: str, fallback: str = "document") -> str:
    value = re.sub(r"[^a-zA-Z0-9]+", "-", value).strip("-").lower()
    return value[:80] or fallback


def _short_hash(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8")).hexdigest()[:10]


def _extract_pdf_text(pdf_bytes: bytes) -> str:
    with fitz.open(stream=pdf_bytes, filetype="pdf") as doc:
        parts: List[str] = []
        for page in doc:
            parts.append(page.get_text("text"))
        return "\n".join(parts).strip()


def _render_report_html(source_urls: List[str], documents: List[PortalDocument]) -> str:
    sections = []
    for doc in documents:
        sections.append(
            f"""
            <section style="margin: 18px 0 24px; padding: 16px; border: 1px solid #dbe4f0; border-radius: 12px;">
              <div style="font-size: 14px; color: #35506f; font-weight: 700;">{doc.kind.upper()}</div>
              <h2 style="font-size: 20px; margin: 6px 0 8px;">{doc.title}</h2>
              <div style="font-size: 12px; color: #62748a; word-break: break-word;">{doc.url}</div>
              <pre style="white-space: pre-wrap; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial; font-size: 12px; line-height: 1.55; color: #0f172a; background: #f8fbff; padding: 12px; border-radius: 10px; margin-top: 12px;">{doc.text[:12000]}</pre>
            </section>
            """
        )
    source_list = "".join(f"<li>{url}</li>" for url in source_urls)
    return f"""
    <html>
      <head>
        <meta charset="utf-8" />
        <title>Portal Scrape Report</title>
        <style>
          @page {{ size: A4; margin: 16mm; }}
          body {{ font-family: Arial, sans-serif; color: #0f172a; }}
          h1 {{ font-size: 28px; margin-bottom: 6px; }}
          .meta {{ color: #64748b; font-size: 12px; }}
        </style>
      </head>
      <body>
        <h1>Portal Scrape Report</h1>
        <div class="meta">Generated from official portal pages and downloadable documents.</div>
        <h3>Seed URLs</h3>
        <ul>{source_list}</ul>
        <h3>Collected Documents</h3>
        {''.join(sections) if sections else '<p>No documents collected.</p>'}
      </body>
    </html>
    """


def scrape_portals_with_playwright(
    start_urls: List[str],
    allowed_domains: Optional[List[str]] = None,
    max_pages: int = 12,
    max_depth: int = 1,
    fast_mode: bool = True,
) -> Dict:
    """
    Crawl official portal pages with Playwright, extract page text and linked PDFs,
    and produce a combined PDF report of the gathered evidence.
    """
    try:
        from playwright.sync_api import sync_playwright
    except Exception as exc:
        return {"success": False, "error": f"Playwright unavailable: {exc}"}

    queue: List[tuple[str, int]] = [(url, 0) for url in start_urls if url]
    visited: Set[str] = set()
    collected: List[PortalDocument] = []
    domains = allowed_domains or [urlparse(u).netloc for u in start_urls if urlparse(u).netloc]

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(accept_downloads=True)
            page = context.new_page()

            while queue and len(visited) < max_pages:
                current_url, depth = queue.pop(0)
                if current_url in visited:
                    continue
                if domains and not any(_same_domain(current_url, domain) for domain in domains):
                    continue
                visited.add(current_url)
                logging.info("Crawling portal page: %s", current_url)

                try:
                    page.goto(current_url, wait_until="domcontentloaded", timeout=25000)
                    if not fast_mode:
                        page.wait_for_timeout(500)
                    title = (page.title() or current_url).strip()
                    body_text = page.locator("body").inner_text(timeout=5000).strip()
                    collected.append(
                        PortalDocument(
                            title=title,
                            url=current_url,
                            source_page=current_url,
                            kind="page",
                            text=body_text,
                        )
                    )

                    links = page.locator("a[href]")
                    count = links.count()
                    for i in range(count):
                        try:
                            href = links.nth(i).get_attribute("href")
                            if not href:
                                continue
                            resolved = _normalize_url(current_url, href)
                            lower = resolved.lower()
                            if lower.endswith(".pdf") or "pdf" in lower:
                                pdf_title = (links.nth(i).inner_text(timeout=2000) or resolved).strip() or resolved
                                try:
                                    pdf_resp = context.request.get(resolved, timeout=45000)
                                    if pdf_resp.ok:
                                        pdf_text = _extract_pdf_text(pdf_resp.body())
                                        collected.append(
                                            PortalDocument(
                                                title=pdf_title,
                                                url=resolved,
                                                source_page=current_url,
                                                kind="pdf",
                                                text=pdf_text or "[PDF text extraction produced no readable text.]",
                                            )
                                        )
                                except Exception as exc:
                                    collected.append(
                                        PortalDocument(
                                            title=pdf_title,
                                            url=resolved,
                                            source_page=current_url,
                                            kind="pdf",
                                            text=f"[PDF fetch failed: {exc}]",
                                        )
                                    )
                            elif (not fast_mode) and depth < max_depth and any(_same_domain(resolved, domain) for domain in domains):
                                if resolved not in visited:
                                    queue.append((resolved, depth + 1))
                        except Exception:
                            continue
                except Exception as exc:
                    collected.append(
                        PortalDocument(
                            title=current_url,
                            url=current_url,
                            source_page=current_url,
                            kind="error",
                            text=f"[Page crawl failed: {exc}]",
                        )
                    )

            browser.close()

        report_basename = f"portal-scrape-{_slug(start_urls[0] if start_urls else 'portal')}-{_short_hash('|'.join(start_urls))}"
        html_path = OUTPUT_DIR / f"{report_basename}.html"
        pdf_path = OUTPUT_DIR / f"{report_basename}.pdf"
        html_path.write_text(_render_report_html(start_urls, collected), encoding="utf-8")

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            page = browser.new_page()
            page.goto(html_path.as_uri(), wait_until="load", timeout=25000)
            page.pdf(path=str(pdf_path), format="A4", print_background=True)
            browser.close()

        return {
            "success": True,
            "report_pdf": str(pdf_path),
            "report_html": str(html_path),
            "documents": [asdict(doc) for doc in collected],
            "visited_urls": list(visited),
        }
    except Exception as exc:
        logging.exception("Portal scrape failed")
        return {"success": False, "error": str(exc), "documents": [asdict(doc) for doc in collected]}
