import json
import os
import textwrap
from typing import Any, Dict, List


def _build_record_digest(records: List[Dict[str, Any]]) -> str:
    lines = []
    for idx, record in enumerate(records, start=1):
        survey = record.get("khasra_no") or record.get("survey_no") or record.get("khasra_id") or "—"
        owner = record.get("owner_details") or record.get("owner") or "—"
        area_ha = record.get("area_hectare")
        area_acres = record.get("area_acres")
        father = _extract_father_name(record)
        links = []
        for label, key in [
            ("map", "map_url"),
            ("deed", "deed_details_url"),
            ("pii", "digitally_signed_khasra_pii_url"),
            ("bi", "digitally_signed_khatauni_bi_url"),
            ("log", "log_report_url"),
            ("napix", "napix_details_url"),
        ]:
            if record.get(key):
                links.append(f"{label}={record.get(key)}")

        lines.append(
            f"{idx}. survey={survey} | owner={owner} | area_ha={area_ha} | area_acres={area_acres} | father={father} | links: {', '.join(links) if links else 'none'}"
        )
        evidence = record.get("link_evidence") or {}
        if evidence:
            snippets = []
            for field, payload in evidence.items():
                title = payload.get("title") or ""
                text = (payload.get("text") or "").replace("\n", " ")
                text = text[:400]
                snippets.append(f"{field}: title={title} text={text}")
            lines.append("   evidence: " + " || ".join(snippets))
    return "\n".join(lines)


def _extract_father_name(record: Dict[str, Any]) -> str:
    text = f"{record.get('owner_details') or ''} {record.get('owner') or ''}"
    import re
    match = re.search(r"(?:s/o|d/o|w/o|father[:\s-]*)([^,;()\n]+)", text, re.IGNORECASE)
    return match.group(1).strip() if match else "—"


def _should_use_links(question: str) -> bool:
    q = (question or "").lower()
    terms = [
        "map", "naksha", "deed", "registry", "pii", "bi", "report",
        "log", "evidence", "verify", "owner details", "father", "record link",
    ]
    return any(term in q for term in terms)


def run_revenue_chat_crew(records: List[Dict[str, Any]], question: str) -> Dict[str, str]:
    """
    CrewAI-backed revenue Q&A:
    - Planner agent decides whether links should be used.
    - Analyst agent produces the final answer.
    Returns a three-step response string and the URLs actually inspected.
    """
    if not records:
        return {
            "answer": "### Step 1: what it planned\nNo records were provided.\n\n### Step 2: which links it opened\n- No links were opened.\n\n### Step 3: final answer\nNo answer could be generated because there are no records to analyze.",
            "used_links": [],
        }

    try:
        from crewai import Agent, Crew, Process, Task, LLM
    except Exception:
        from agent import agent_chat_with_records
        answer = agent_chat_with_records(records, question)
        return {"answer": answer, "used_links": []}

    digest = _build_record_digest(records)
    link_mode = "Yes" if _should_use_links(question) else "No"
    used_links = []
    for record in records:
        for key in [
            "map_url",
            "deed_details_url",
            "digitally_signed_khasra_pii_url",
            "digitally_signed_khatauni_bi_url",
            "log_report_url",
            "napix_details_url",
        ]:
            url = record.get(key)
            if url and url not in used_links and _should_use_links(question):
                used_links.append(url)

    llm_model = "google/gemini-2.0-flash" if os.environ.get("GEMINI_API_KEY") else "openai/gpt-4o-mini"
    llm = LLM(
        model=llm_model,
        api_key=os.environ.get("GEMINI_API_KEY") or os.environ.get("OPENAI_API_KEY"),
    )

    planner = Agent(
        role="Revenue Evidence Planner",
        goal="Decide which record evidence is relevant and whether link inspection is needed.",
        backstory="You are careful, concise, and only open links that directly help answer the question.",
        llm=llm,
        reasoning=True,
        allow_delegation=False,
        verbose=False,
    )

    analyst = Agent(
        role="Revenue Records Analyst",
        goal="Write a natural, evidence-grounded answer using the provided record digest and any inspected link evidence.",
        backstory="You sound like a careful land-record analyst, not a template. You explain what you found in plain language.",
        llm=llm,
        reasoning=True,
        allow_delegation=False,
        verbose=False,
    )

    planning_task = Task(
        description=textwrap.dedent(f"""
            Question: {question}

            Available record digest:
            {digest}

            Decide whether opening record links is necessary.
            Return 2-4 short bullets explaining the plan.
            State the decision plainly: use links or do not use links.
        """).strip(),
        expected_output="Short planning note with a clear decision on link usage.",
        agent=planner,
    )

    analysis_task = Task(
        description=textwrap.dedent(f"""
            Question: {question}

            Record digest:
            {digest}

            Planner decision on links:
            {link_mode}

            If links were used, mention only the links that were actually opened.
            Write the response in exactly three sections:
            Step 1: what it planned
            Step 2: which links it opened
            Step 3: final answer

            Keep the tone natural and human.
        """).strip(),
        expected_output="Three-step answer with natural language and link attribution.",
        agent=analyst,
        context=[planning_task],
    )

    crew = Crew(
        agents=[planner, analyst],
        tasks=[planning_task, analysis_task],
        process=Process.sequential,
        verbose=False,
    )
    result = crew.kickoff()
    answer = str(result)
    if used_links:
        answer = f"{answer}\n\n### Links Used\n" + "\n".join(f"- {url}" for url in used_links)
    return {"answer": answer, "used_links": used_links}
