"""
assistant_engine.py

Takes the raw output of risk_engine.generate_privacy_summary() and:
  - Sorts and normalizes recommendations
  - Chooses a highlighted recommendation
  - Enriches the narrative using Claude (claude-opus-4-6) when
    ANTHROPIC_API_KEY is set, with graceful deterministic fallback

Set ANTHROPIC_API_KEY in your environment to enable AI narratives.
"""

from __future__ import annotations
import json
import logging
import os
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)


# ── Claude client (lazy-loaded so the app runs fine without an API key) ────────

_claude_client = None


def _get_claude_client():
    global _claude_client
    if _claude_client is not None:
        return _claude_client
    api_key = os.environ.get("ANTHROPIC_API_KEY")
    if not api_key:
        return None
    try:
        import anthropic  # noqa: PLC0415
        _claude_client = anthropic.Anthropic(api_key=api_key)
        return _claude_client
    except ImportError:
        logger.warning(
            "anthropic package not installed — "
            "run `pip install anthropic` to enable AI narratives."
        )
        return None


# ── Helpers ────────────────────────────────────────────────────────────────────

def _priority_value(priority: str) -> int:
    return {"high": 3, "medium": 2, "low": 1}.get(priority, 1)


def _choose_highlight(recommendations: List[Dict[str, Any]]) -> Optional[str]:
    if not recommendations:
        return None
    adjust = [r for r in recommendations if r.get("type") == "adjust_profile"]
    adjust.sort(key=lambda r: _priority_value(r.get("priority", "low")), reverse=True)
    if adjust:
        return adjust[0]["id"]
    recs_sorted = sorted(
        recommendations,
        key=lambda r: _priority_value(r.get("priority", "low")),
        reverse=True,
    )
    return recs_sorted[0]["id"]


# ── Deterministic fallback narrative ──────────────────────────────────────────

def _build_deterministic_narrative(raw_summary: Dict[str, Any]) -> Dict[str, str]:
    risk = raw_summary.get("risk", {})
    score = risk.get("score")
    level = risk.get("level", "unknown")
    existing = raw_summary.get("narrative", {})

    short = existing.get("short") or f"Your privacy risk score is {score} ({level})."
    long_ = existing.get("long") or short
    if long_ and not long_.startswith("Overall"):
        long_ = f"Overall, your privacy risk score is {score} ({level}). " + long_

    return {"short": short, "long": long_}


# ── Claude narrative generation ────────────────────────────────────────────────

def _build_claude_prompt(raw_summary: Dict[str, Any]) -> str:
    risk = raw_summary.get("risk", {})
    activity = raw_summary.get("activity", {})
    flag_summary = raw_summary.get("flag_summary", {})
    top_concerns = raw_summary.get("top_concerns", [])
    profile_analysis = raw_summary.get("profile_analysis", {})
    recommendations = raw_summary.get("recommendations", [])

    score = risk.get("score", "unknown")
    level = (risk.get("level") or "unknown").upper()
    trend = risk.get("trend", {})
    trend_dir = trend.get("direction", "flat")
    trend_delta = trend.get("delta", 0)
    delta_str = f"{'+' if trend_delta > 0 else ''}{trend_delta}"

    ap = profile_analysis.get("active_profile")
    profile_mode = ap.get("mode", "balanced").title() if ap else "None set"

    concerns_lines = "\n".join(
        f"  - {c['name']}: score {c.get('risk_score','?')}, "
        f"severity {c.get('severity','?')}, "
        f"{c.get('flags_last_7d', 0)} flag(s) this week"
        for c in top_concerns[:3]
    ) or "  - No major concerns flagged this week"

    rec_lines = "\n".join(
        f"  - {r.get('title', '')}: {r.get('description', '')}"
        for r in recommendations[:3]
    ) or "  - No recommendations at this time"

    return f"""You are AssIstant, a privacy risk AI. Generate a privacy status update for this user.

DATA:
- Risk score: {score}/100 ({level})
- Trend: {trend_dir} ({delta_str} pts)
- Active profile: {profile_mode}
- Flags (7d): {flag_summary.get('total_flags', 0)} total, {flag_summary.get('total_flags_24h', 0)} in last 24h
- Highest severity: {flag_summary.get('highest_severity', 'none')}
- Events logged (24h): {activity.get('logs_last_24h', 0)}

Top concerns:
{concerns_lines}

Recommended actions:
{rec_lines}

Respond with ONLY a valid JSON object, no markdown, no extra text:
{{"short": "<one sentence, max 20 words, direct and human>", "long": "<2-3 sentences: score + key concern + trend + clear takeaway>"}}

Write in second person. Be specific and honest."""


def _call_claude_narrative(raw_summary: Dict[str, Any]) -> Optional[Dict[str, str]]:
    """
    Ask Claude to generate a richer narrative.
    Returns {"short": ..., "long": ...} or None on any failure.
    """
    client = _get_claude_client()
    if client is None:
        return None

    try:
        import anthropic  # noqa: PLC0415

        prompt = _build_claude_prompt(raw_summary)

        with client.messages.stream(
            model="claude-opus-4-6",
            max_tokens=350,
            thinking={"type": "adaptive"},
            system=(
                "You are a concise privacy risk assistant. "
                "Always respond with only a raw JSON object — no markdown fences, "
                "no preamble, no trailing text."
            ),
            messages=[{"role": "user", "content": prompt}],
        ) as stream:
            final = stream.get_final_message()

        # Extract the text block (thinking blocks are separate and have no .text attr check)
        text_content = next(
            (b.text for b in final.content if getattr(b, "type", None) == "text"),
            None,
        )
        if not text_content:
            return None

        text_content = text_content.strip()
        # Strip markdown fences in case they appear despite instructions
        if text_content.startswith("```"):
            lines = text_content.splitlines()
            inner = [l for l in lines if not l.startswith("```")]
            text_content = "\n".join(inner).strip()

        parsed = json.loads(text_content)
        short = (parsed.get("short") or "").strip()
        long_ = (parsed.get("long") or "").strip()

        if short and long_:
            return {"short": short, "long": long_}
        return None

    except Exception as exc:
        logger.warning("Claude narrative generation failed (%s): %s", type(exc).__name__, exc)
        return None


# ── Main engine ────────────────────────────────────────────────────────────────

def run_assistant_engine(raw_summary: Dict[str, Any]) -> Dict[str, Any]:
    """
    Take the raw summary from risk_engine and apply assistant logic.

    Returns a dict with:
      - recommendations sorted by priority, one highlighted
      - narrative from Claude if ANTHROPIC_API_KEY is set, deterministic otherwise
      - narrative_source: "claude" | "deterministic"
    """
    final = dict(raw_summary)

    # Sort and highlight recommendations
    recs = list(raw_summary.get("recommendations", []))
    recs_sorted = sorted(
        recs,
        key=lambda r: _priority_value(r.get("priority", "low")),
        reverse=True,
    )
    highlight_id = _choose_highlight(recs_sorted)
    for r in recs_sorted:
        r["highlight"] = r["id"] == highlight_id
    final["recommendations"] = recs_sorted

    # Generate narrative — Claude when available, deterministic fallback otherwise
    claude_narrative = _call_claude_narrative(raw_summary)
    if claude_narrative:
        final["narrative"] = claude_narrative
        final["narrative_source"] = "claude"
    else:
        final["narrative"] = _build_deterministic_narrative(raw_summary)
        final["narrative_source"] = "deterministic"

    return final
