#!/usr/bin/env python3
"""One-shot JobSpy sidecar.

Reads ONE JSON object on stdin (a single board, its target roles and one or
more geo/remote slices folded into the caller's repeated invocations) and writes
a JSON envelope on stdout:

    {"ok": bool, "site": str, "count": int, "errors": [str], "records": [obj]}

Contract:
- Loops `search_terms`, calling `scrape_jobs(site_name=[site], ...)` per term.
- Per-term / 429 failures are caught into `errors[]`; partial records are still
  returned and the process exits 0.
- Only a catastrophic failure (bad stdin, JobSpy import error) writes an
  `ok: false` envelope and exits non-zero.
- Serialization is NaN-safe: every field is coerced by `clean()` into plain
  JSON (None / str / number / bool / list). We never use `df.to_json()` because
  pandas NaN/NaT emit invalid-JSON tokens.
- `date_posted` is emitted via `.isoformat()` so the TS `toIso()` is
  runtime-independent.

Input fields (all optional except `site`):
    site, search_terms[], location, country_indeed, is_remote, results_wanted,
    hours_old, google_search_term (template, "{term}" replaced per role),
    proxies[], job_type, description_format, linkedin_fetch_description, timeout_ms
"""
import sys
import json
import math
import datetime

# Fields we keep from JobSpy's (wide) DataFrame.
KEEP = [
    "id", "site", "job_url", "job_url_direct", "title", "company", "location",
    "date_posted", "job_type", "salary_source", "interval", "min_amount",
    "max_amount", "currency", "is_remote", "job_level", "job_function",
    "description", "skills", "company_industry",
]


def clean(v):
    """Coerce one pandas/numpy value into a JSON-safe Python primitive."""
    if v is None:
        return None
    # pandas NaT / NaN (also catches numpy floats via duck-typed isna below)
    if isinstance(v, float):
        return None if math.isnan(v) else v
    try:
        import pandas as pd
        if v is pd.NaT or (not isinstance(v, (list, tuple, dict)) and pd.isna(v)):
            return None
    except (TypeError, ValueError):
        pass
    if isinstance(v, (datetime.date, datetime.datetime)):
        return v.isoformat()
    # numpy scalar -> python scalar
    item = getattr(v, "item", None)
    if callable(item):
        try:
            return clean(item())
        except (ValueError, TypeError):
            pass
    if isinstance(v, (list, tuple)):
        out = [clean(x) for x in v]
        return [x for x in out if x is not None] or None
    if isinstance(v, (bytes, bytearray)):
        return v.decode("utf-8", "replace")
    return v


def record_from_row(row, columns):
    rec = {}
    for col in KEEP:
        if col in columns:
            rec[col] = clean(row[col])
        else:
            rec[col] = None
    return rec


def main():
    try:
        cfg = json.loads(sys.stdin.read() or "{}")
    except (ValueError, TypeError) as e:
        print(json.dumps({"ok": False, "site": "?", "count": 0,
                          "errors": [f"bad stdin: {e}"], "records": []}))
        return 1

    site = cfg.get("site")
    if not site:
        print(json.dumps({"ok": False, "site": "?", "count": 0,
                          "errors": ["missing 'site'"], "records": []}))
        return 1

    try:
        from jobspy import scrape_jobs
    except Exception as e:  # noqa: BLE001 — import failure is catastrophic
        print(json.dumps({"ok": False, "site": site, "count": 0,
                          "errors": [f"jobspy import failed: {e}"], "records": []}))
        return 1

    terms = cfg.get("search_terms") or [cfg.get("search_term")]
    terms = [t for t in terms if t]
    errors = []
    records = []
    seen_ids = set()

    base = dict(
        site_name=[site],
        location=cfg.get("location"),
        country_indeed=cfg.get("country_indeed", "usa"),
        is_remote=bool(cfg.get("is_remote", False)),
        results_wanted=int(cfg.get("results_wanted", 25)),
        description_format=cfg.get("description_format", "markdown"),
        verbose=0,
    )
    if cfg.get("hours_old"):
        base["hours_old"] = int(cfg["hours_old"])
    if cfg.get("job_type"):
        base["job_type"] = cfg["job_type"]
    if cfg.get("proxies"):
        base["proxies"] = cfg["proxies"]
    if cfg.get("linkedin_fetch_description"):
        base["linkedin_fetch_description"] = True

    gst_template = cfg.get("google_search_term")

    for term in terms:
        try:
            kwargs = dict(base)
            kwargs["search_term"] = term
            if site == "google" and gst_template:
                kwargs["google_search_term"] = gst_template.replace("{term}", term)
            df = scrape_jobs(**kwargs)
            cols = list(df.columns)
            for _, row in df.iterrows():
                rec = record_from_row(row, cols)
                key = rec.get("id") or rec.get("job_url")
                if key and key in seen_ids:
                    continue
                if key:
                    seen_ids.add(key)
                records.append(rec)
        except Exception as e:  # noqa: BLE001 — per-term failure is non-fatal
            errors.append(f"{term}: {type(e).__name__}: {e}")

    print(json.dumps({"ok": True, "site": site, "count": len(records),
                      "errors": errors, "records": records}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
