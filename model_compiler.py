"""General model-first dataset planner, multi-source extractor, and bridge-join compiler."""

from __future__ import annotations

import base64
import hashlib
import json
import re
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

import image_datasets

MODEL_BRIEF_RE = re.compile(
    r"\b(?:create|build|train|develop|make|design)\s+(?:a|an|my|the)?\s*(?:\w+\s+){0,2}"
    r"(?:ml\s+|ai\s+|predictive\s+|classification\s+|regression\s+)?model\b"
    r"|\bmodel\s+(?:that|to)\s+(?:predict\w*|classif\w*|forecast\w*|estimat\w*|detect\w*|infer\w*)"
    r"|\bpredict\w*\s+.+\b(?:based on|from|using)\b",
    re.I,
)

STRUCTURED_ATTR_RE = re.compile(
    r"\b(?:along\s+with|as\s+well\s+as|together\s+with|plus\s+their|and\s+their|with\s+their|"
    r"including\s+their|region\b|where\s+they|most\s+commonly\s+found|native\s+to|habitat|"
    r"toxicity|toxic|edib\w*|poison\w*|country\s+of|origin|nutrition|calories|price|cost|"
    r"weight|size|lifespan|population|symptoms|diagnosis|properties|attributes|metadata|"
    r"specifications|specs|species\s+and|meaning\s+and)\b",
    re.I,
)

NON_PHOTO_TITLE_RE = re.compile(
    r"\b(?:microscop\w*|epidermis|histolog\w*|diagram|schematic|map|distribution|range\s*map|"
    r"illustration|drawing|sketch|icon|logo|chart|graph|herbarium|specimen\s+sheet|scan|x-ray|sem\b|tem\b)\b",
    re.I,
)

PHOTO_PICK_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "best_index": {"type": ["integer", "null"]},
        "reason": {"type": "string"},
    },
    "required": ["best_index", "reason"],
}

MODEL_PLAN_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "task_type": {
            "type": "string",
            "enum": ["classification", "regression", "forecasting", "ranking", "multimodal_structured"],
        },
        "target_variable": {"type": "string"},
        "input_signal": {"type": "string"},
        "include_images": {"type": "boolean"},
        "image_subject": {"type": "string"},
        "needs_bridge_join": {"type": "boolean"},
        "reasoning": {"type": "string"},
        "join_strategy": {
            "type": "object",
            "additionalProperties": False,
            "properties": {
                "bridge_field": {"type": "string"},
                "match_mode": {
                    "type": "string",
                    "enum": ["nearest_number", "exact_text", "token_overlap", "none"],
                },
                "max_numeric_diff_pct": {"type": "number"},
                "join_explanation": {"type": "string"},
            },
            "required": ["bridge_field", "match_mode", "max_numeric_diff_pct", "join_explanation"],
        },
        "tables": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "id": {"type": "string", "enum": ["primary", "secondary"]},
                    "name": {"type": "string"},
                    "role": {
                        "type": "string",
                        "enum": ["target_entities", "signal_observations", "direct_records"],
                    },
                    "entity_field": {"type": "string"},
                    "fields": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "name": {"type": "string"},
                                "kind": {"type": "string", "enum": ["text", "number", "boolean"]},
                                "unit": {"type": "string"},
                                "description": {"type": "string"},
                            },
                            "required": ["name", "kind", "unit", "description"],
                        },
                    },
                    "keenable_queries": {"type": "array", "items": {"type": "string"}},
                    "keenable_objective": {"type": "string"},
                },
                "required": [
                    "id", "name", "role", "entity_field", "fields",
                    "keenable_queries", "keenable_objective",
                ],
            },
        },
    },
    "required": [
        "task_type", "target_variable", "input_signal", "include_images", "image_subject",
        "needs_bridge_join", "reasoning", "join_strategy", "tables",
    ],
}

EXTRACTION_SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "properties": {
        "rows": {
            "type": "array",
            "items": {
                "type": "object",
                "additionalProperties": False,
                "properties": {
                    "entity": {"type": "string"},
                    "evidence_id": {"type": "string"},
                    "quote": {"type": "string"},
                    "fields": {
                        "type": "array",
                        "items": {
                            "type": "object",
                            "additionalProperties": False,
                            "properties": {
                                "name": {"type": "string"},
                                "value": {
                                    "anyOf": [
                                        {"type": "string"},
                                        {"type": "number"},
                                        {"type": "boolean"},
                                        {"type": "null"},
                                    ]
                                },
                            },
                            "required": ["name", "value"],
                        },
                    },
                },
                "required": ["entity", "evidence_id", "quote", "fields"],
            },
        }
    },
    "required": ["rows"],
}

WORD_RE = re.compile(r"[a-z0-9]+")
NUMBER_RE = re.compile(r"[-+−–]?\d+(?:,\d{3})*(?:\.\d+)?")
UNIT_NUM_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|ml|fl\.?\s*oz|oz|g|kg|bpm|beats/min|mm\s*hg|%|mw|gw|kw|kwh|"
    r"min|mins|minutes|hr|hrs|hours|days|months|years|usd|eur|°c|°f|ppm|ms)\b",
    re.I,
)
BOILERPLATE_RE = re.compile(
    r"\b(?:references|bibliography|acknowledg(?:e)?ments|conflict of interest|"
    r"funding statement|cookie policy|privacy policy|sign in|subscribe to read)\b",
    re.I,
)
PAYWALL_DOMAINS = {
    "statista.com",
    "sciencedirect.com",
    "springer.com",
    "nature.com",
    "wiley.com",
    "tandfonline.com",
}


def is_model_brief(brief: str) -> bool:
    return bool(MODEL_BRIEF_RE.search(brief or ""))


def is_multimodal_structured_brief(brief: str) -> bool:
    """True when a brief asks for photos/images PLUS structured attributes (region, toxicity, specs, etc.)."""
    return image_datasets.wants_images(brief or "") and bool(STRUCTURED_ATTR_RE.search(brief or ""))


def needs_model_compiler(brief: str) -> bool:
    return is_model_brief(brief) or is_multimodal_structured_brief(brief)


def slugify(name: str) -> str:
    return "_".join(WORD_RE.findall((name or "").casefold()))[:64]


def normalize_text(text: str) -> str:
    cleaned = (text or "").replace("\u2018", "'").replace("\u2019", "'")
    cleaned = cleaned.replace("\u201c", '"').replace("\u201d", '"')
    cleaned = cleaned.replace("\u2013", "-").replace("\u2014", "-").replace("\u2212", "-")
    return " ".join(cleaned.split())


def quote_in_passage(quote: str, passage: str) -> bool:
    q = normalize_text(quote).casefold()
    p = normalize_text(passage).casefold()
    if len(q) < 5:
        return False
    if q in p:
        return True
    # Also check markdown-link-unwrapped passage so quoting "[Red Bull](https://...) | 80" as "Red Bull | 80" matches verbatim.
    p_plain = normalize_text(re.sub(r"\[([^\]]+)\]\(https?://[^)]+\)", r"\1", p))
    if q in p_plain:
        return True
    if len(q) < 10:
        return False
    # Strip markdown punctuation (bold/pipes/links) and check contiguous word run.
    q_words = WORD_RE.findall(q)
    p_words = WORD_RE.findall(p_plain)
    if len(q_words) < 3:
        return False
    q_joined = " ".join(q_words)
    p_joined = " ".join(p_words)
    if q_joined in p_joined:
        return True
    # Allow minor ellipsis/table-cell gap if >= 85% of quote tokens appear inside a short window.
    window = max(len(q_words) + 8, int(len(q_words) * 1.5))
    q_set = set(q_words)
    if not q_set:
        return False
    best = 0
    for idx in range(0, max(1, len(p_words) - len(q_words) + 1), 2):
        chunk = set(p_words[idx:idx + window])
        overlap = len(q_set & chunk)
        if overlap > best:
            best = overlap
            if best / len(q_set) >= 0.85:
                return True
    return False


NUMBER_WORDS = {
    "zero": 0.0, "one": 1.0, "two": 2.0, "three": 3.0, "four": 4.0, "five": 5.0,
    "six": 6.0, "seven": 7.0, "eight": 8.0, "nine": 9.0, "ten": 10.0,
    "eleven": 11.0, "twelve": 12.0, "fifteen": 15.0, "twenty": 20.0,
    "thirty": 30.0, "forty": 40.0, "fifty": 50.0, "hundred": 100.0,
}
SCALE_MULTIPLIERS = {
    "k": 1e3, "thousand": 1e3,
    "m": 1e6, "million": 1e6, "mln": 1e6,
    "b": 1e9, "bn": 1e9, "billion": 1e9,
    "t": 1e12, "tn": 1e12, "trillion": 1e12,
}
SCALE_NUM_RE = re.compile(
    r"([-+−–]?\d+(?:,\d{3})*(?:\.\d+)?)\s*(thousand|million|mln|billion|bn|trillion|tn|[kmb])\b",
    re.I,
)
WORD_SCALE_RE = re.compile(
    r"\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|hundred)\s+"
    r"(thousand|million|billion|trillion)\b",
    re.I,
)
UNIT_CONV_RE = re.compile(
    r"([-+−–]?\d+(?:,\d{3})*(?:\.\d+)?|\b(?:one|two|three|four|five|six|seven|eight|nine|ten)\b)\s*"
    r"(g\s*/\s*cm[³3]|grams?\s+per\s+cubic\s+centimet(?:er|re)|"
    r"fl\.?\s*oz\.?|fluid\s+ounces?|ounces?|oz\b|ml\b|millilit(?:er|re)s?|lit(?:er|re)s?|(?<=\d)\s*l\b|"
    r"mt\b|megaton(?:ne)?s?|kt\b|kiloton(?:ne)?s?|ton(?:ne)?s?\b|"
    r"kg\b|kilograms?|mg\b|milligrams?|grams?|(?<=\d)\s*g\b|"
    r"miles?|mi\b|km\b|kilomet(?:er|re)s?|feet|foot|ft\b|met(?:er|re)s?\b|lbs?\b|pounds?|"
    r"gw\b|gigawatts?|mw\b|megawatts?|hours?|hrs?\b|(?<=\d)\s*h\b|minutes?|mins?\b|"
    r"[°⁰]\s*f\b|deg(?:rees?)?\s*f\b|[°⁰]\s*c\b|deg(?:rees?)?\s*c\b)",
    re.I,
)
COMPOUND_DURATION_RE = re.compile(
    r"\b(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\s*(?:and\s+)?(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b",
    re.I,
)
AMBIENT_ZERO_RE = re.compile(
    r"\b(?:ambient\s+pressure|atmospheric\s+pressure|normal\s+pressure|no\s+salt|without\s+(?:the\s+addition\s+of\s+)?salt|"
    r"salt[- ]free|sugar[- ]free|zero\s+(?:pressure|salt|sugar|caffeine|cost|fee|emissions?))\b",
    re.I,
)
YEAR_SPAN_RE = re.compile(r"\b((?:19|20)\d{2})\s*[-–—]\s*((?:19|20)\d{2})\b")
RATIO_FIELD_RE = re.compile(r"(?:pct|percent|rate|ratio|share|proportion|incidence|prevalence|dropout|dnf|finisher)", re.I)

GEO_ALIASES = {
    "us": "united states", "u s": "united states", "usa": "united states", "u s a": "united states",
    "united states of america": "united states", "uk": "united kingdom", "u k": "united kingdom",
    "great britain": "united kingdom", "britain": "united kingdom",
    "dc": "district of columbia", "d c": "district of columbia", "washington dc": "district of columbia",
    "washington d c": "district of columbia",
    "south korea": "republic of korea", "korea republic of": "republic of korea", "korea south": "republic of korea",
    "russia": "russian federation", "czechia": "czech republic", "turkiye": "turkey",
    "al": "alabama", "ak": "alaska", "az": "arizona", "ar": "arkansas", "ca": "california",
    "co": "colorado", "ct": "connecticut", "de": "delaware", "fl": "florida", "ga": "georgia",
    "hi": "hawaii", "id": "idaho", "il": "illinois", "in": "indiana", "ia": "iowa",
    "ks": "kansas", "ky": "kentucky", "la": "louisiana", "me": "maine", "md": "maryland",
    "ma": "massachusetts", "mi": "michigan", "mn": "minnesota", "ms": "mississippi", "mo": "missouri",
    "mt": "montana", "ne": "nebraska", "nv": "nevada", "nh": "new hampshire", "nj": "new jersey",
    "nm": "new mexico", "ny": "new york", "nc": "north carolina", "nd": "north dakota", "oh": "ohio",
    "ok": "oklahoma", "or": "oregon", "pa": "pennsylvania", "ri": "rhode island", "sc": "south carolina",
    "sd": "south dakota", "tn": "tennessee", "tx": "texas", "ut": "utah", "vt": "vermont",
    "va": "virginia", "wa": "washington", "wv": "west virginia", "wi": "wisconsin", "wy": "wyoming",
}


def normalize_join_key(value) -> str:
    """Normalize text join keys (states, countries, species, entities) for reliable cross-table joins."""
    text = normalize_text(str(value or "")).casefold()
    text = re.sub(r"\([^)]*\)", "", text)
    words = WORD_RE.findall(text)
    if not words:
        return ""
    joined = " ".join(words)
    return GEO_ALIASES.get(joined, joined)


def _add_rounded(values: list[float], val: float) -> None:
    values.append(val)
    values.append(round(val, 2))
    values.append(round(val, 1))
    values.append(float(round(val)))


def raw_passage_numbers(passage: str) -> list[float]:
    """Extract only literal digits and written number words (no converted copies) for exact ratio verification."""
    values: list[float] = []
    if not passage:
        return values
    for raw in NUMBER_RE.findall(passage):
        normalized = raw.replace(",", "").replace("\u2212", "-").replace("\u2013", "-")
        try:
            values.append(float(normalized))
        except ValueError:
            continue
    lower = passage.casefold()
    for word, num in NUMBER_WORDS.items():
        if re.search(rf"\b{word}\b", lower):
            values.append(num)
    return values


def passage_numbers(passage: str) -> list[float]:
    values: list[float] = []
    if not passage:
        return values

    for raw in NUMBER_RE.findall(passage):
        normalized = raw.replace(",", "").replace("\u2212", "-").replace("\u2013", "-")
        try:
            values.append(float(normalized))
        except ValueError:
            continue

    lower = passage.casefold()
    for word, num in NUMBER_WORDS.items():
        if re.search(rf"\b{word}\b", lower):
            values.append(num)
    if AMBIENT_ZERO_RE.search(passage):
        values.append(0.0)
    # Year spans like "2014-2016" ground intermediate years (e.g., 2015 midpoint).
    for y1_str, y2_str in YEAR_SPAN_RE.findall(passage):
        y1, y2 = int(y1_str), int(y2_str)
        if 1900 <= y1 < y2 <= 2100 and (y2 - y1) <= 10:
            for yr in range(y1, y2 + 1):
                values.append(float(yr))

    # Scale words: "$1.7 billion", "1.3 million", "40 thousand", "100k"
    for num_raw, suffix in SCALE_NUM_RE.findall(passage):
        # Avoid interpreting "30 m" (meters) as 30 million! Only allow bare single-letter 'm'/'b' with currency prefix or no space.
        if suffix.lower() in {"m", "b"} and re.search(rf"{re.escape(num_raw)}\s+{re.escape(suffix)}\b", passage):
            if not re.search(rf"[$€£¥]\s*{re.escape(num_raw)}\s*{re.escape(suffix)}\b", passage, re.I):
                continue
        mult = SCALE_MULTIPLIERS.get(suffix.lower())
        if not mult:
            continue
        try:
            base = float(num_raw.replace(",", "").replace("\u2212", "-").replace("\u2013", "-"))
            _add_rounded(values, base * mult)
        except ValueError:
            continue

    for word, suffix in WORD_SCALE_RE.findall(lower):
        mult = SCALE_MULTIPLIERS.get(suffix.lower())
        if mult and word in NUMBER_WORDS:
            _add_rounded(values, NUMBER_WORDS[word] * mult)

    # Compound durations like "4 h 17 min" or "2 hours 30 minutes" -> minutes and hours.
    for h_raw, m_raw in COMPOUND_DURATION_RE.findall(passage):
        try:
            total_min = float(h_raw) * 60.0 + float(m_raw)
            _add_rounded(values, total_min)
            _add_rounded(values, total_min / 60.0)
        except ValueError:
            continue

    # Standard physical unit conversions when the unit explicitly accompanies the number.
    for num_raw, unit_raw in UNIT_CONV_RE.findall(passage):
        tok = num_raw.strip().casefold()
        if tok in NUMBER_WORDS:
            val = NUMBER_WORDS[tok]
        else:
            try:
                val = float(num_raw.replace(",", "").replace("\u2212", "-").replace("\u2013", "-"))
            except ValueError:
                continue
        u = re.sub(r"\s+", " ", unit_raw.strip().casefold()).rstrip(".")
        if "cm" in u or "cubic" in u:
            _add_rounded(values, val * 1000.0)
        elif "fl" in u or u.startswith("fluid"):
            _add_rounded(values, val * 29.5735)
            _add_rounded(values, val * 30.0)
        elif u == "oz" or u.startswith("ounce"):
            _add_rounded(values, val * 29.5735)
            _add_rounded(values, val * 30.0)
            _add_rounded(values, val * 28.3495)
        elif u == "ml" or u.startswith("millilit"):
            _add_rounded(values, val / 29.5735)
            _add_rounded(values, val / 1000.0)
        elif u == "l" or u.startswith("lit"):
            _add_rounded(values, val * 1000.0)
        elif u == "mt" or u.startswith("megaton"):
            _add_rounded(values, val * 1_000_000.0)
            _add_rounded(values, val * 1_000.0)
        elif u == "kt" or u.startswith("kiloton"):
            _add_rounded(values, val * 1_000.0)
        elif u.startswith("ton"):
            _add_rounded(values, val * 1_000.0)
        elif u == "kg" or u.startswith("kilogram"):
            _add_rounded(values, val * 1000.0)
            _add_rounded(values, val * 2.20462)
        elif u == "mg" or u.startswith("milligram"):
            _add_rounded(values, val / 1000.0)
            _add_rounded(values, val * 1000.0)
        elif u == "g" or u.startswith("gram"):
            _add_rounded(values, val * 1000.0)
            _add_rounded(values, val / 1000.0)
        elif u.startswith("mile") or u == "mi":
            _add_rounded(values, val * 1.60934)
        elif u.startswith("km") or u.startswith("kilomet"):
            _add_rounded(values, val / 1.60934)
        elif u in {"ft", "feet", "foot"}:
            _add_rounded(values, val * 0.3048)
        elif u.startswith("met"):
            _add_rounded(values, val / 0.3048)
        elif u.startswith("lb") or u.startswith("pound"):
            _add_rounded(values, val * 0.453592)
        elif u.startswith("gw") or u.startswith("gigawatt"):
            _add_rounded(values, val * 1000.0)
        elif u.startswith("mw") or u.startswith("megawatt"):
            _add_rounded(values, val / 1000.0)
        elif u == "h" or u.startswith("hour") or u.startswith("hr"):
            _add_rounded(values, val / 24.0)
            _add_rounded(values, val * 60.0)
        elif u.startswith("min"):
            _add_rounded(values, val / 60.0)
            _add_rounded(values, val * 60.0)
        elif u.endswith("f"):
            _add_rounded(values, (val - 32.0) * 5.0 / 9.0)
        elif u.endswith("c"):
            _add_rounded(values, (val * 9.0 / 5.0) + 32.0)

    return values


def number_grounded(
    value: float,
    numbers: list[float],
    *,
    field_name: str = "",
    passage_groups: list[list[float]] | None = None,
) -> bool:
    target = float(value)
    for num in numbers:
        if abs(num - target) <= 1e-3:
            return True
    # Verifiable percentage/rate derived directly from two counts (a, b) in the SAME cited passage (e.g. 40/46 -> 87.0%).
    if field_name and RATIO_FIELD_RE.search(field_name) and 0.0 <= target <= 100.0:
        groups = passage_groups if passage_groups is not None else [numbers]
        for grp in groups:
            pos = sorted({n for n in grp if 0 < n <= 1_000_000})[:30]
            for i, a in enumerate(pos):
                for b in pos[i + 1:]:
                    if b <= a:
                        continue
                    pct = (a / b) * 100.0
                    comp = ((b - a) / b) * 100.0
                    if abs(pct - target) <= 0.15 or abs(comp - target) <= 0.15:
                        return True
    return False


def select_quantitative_passages(
    text: str,
    terms: set[str],
    *,
    facets: list[set[str]] | None = None,
    max_blocks: int = 5,
    block_chars: int = 1600,
) -> list[str]:
    """Slice markdown into blocks and prioritize dense tables, quantitative results, and per-column facet coverage."""
    if not text:
        return []
    paragraphs = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
    blocks = []
    current = ""
    for para in paragraphs:
        if len(para) > block_chars:
            if current:
                blocks.append(current)
                current = ""
            for start in range(0, len(para), block_chars - 200):
                piece = para[start:start + block_chars].strip()
                if len(piece) >= 120:
                    blocks.append(piece)
            continue
        if len(current) + len(para) + 2 <= block_chars:
            current = f"{current}\n\n{para}" if current else para
        else:
            if len(current) >= 120:
                blocks.append(current)
            current = para
    if len(current) >= 120:
        blocks.append(current)
    if not blocks:
        blocks = [text[:block_chars]]

    scored = []
    for idx, block in enumerate(blocks):
        lower = block.casefold()
        words = set(WORD_RE.findall(lower))
        term_hits = len(words & terms)
        unit_hits = len(UNIT_NUM_RE.findall(block))
        num_hits = min(20, len(NUMBER_RE.findall(block)))
        table_pipes = min(15, block.count("|"))
        results_bonus = 4 if re.search(r"\b(results?|table\s+\d|findings?|mean|median|baseline|peak|change|per\s+serving|per\s+can)\b", lower) else 0
        boiler_penalty = 8 if BOILERPLATE_RE.search(lower) else 0
        score = term_hits * 2.5 + unit_hits * 3.0 + num_hits * 0.5 + table_pipes * 0.6 + results_bonus - boiler_penalty
        scored.append((score, idx, block, words))

    selected_indices: set[int] = set()
    chosen: list[tuple[float, int, str]] = []

    # Reserve at least 1 top-matching passage for each distinct planned column/facet so infoboxes don't crowd out later sections.
    if facets:
        facet_cap = max(1, max_blocks - 1)
        for f_terms in facets:
            if len(chosen) >= facet_cap:
                break
            if not f_terms:
                continue
            candidates = [
                (len(words & f_terms) * 4.0 + score * 0.4, score, idx, block)
                for score, idx, block, words in scored
                if idx not in selected_indices and (words & f_terms)
            ]
            if candidates:
                candidates.sort(key=lambda item: (item[0], -item[2]), reverse=True)
                _, sc, idx, blk = candidates[0]
                selected_indices.add(idx)
                chosen.append((sc, idx, blk))

    # Fill any remaining slots by overall score.
    for score, idx, block, _ in sorted(scored, key=lambda item: (item[0], -item[1]), reverse=True):
        if len(chosen) >= max_blocks:
            break
        if idx not in selected_indices:
            selected_indices.add(idx)
            chosen.append((score, idx, block))

    chosen.sort(key=lambda item: item[1])
    return [block for _, _, block in chosen]


def plan_model_dataset(brief: str, ask) -> dict:
    """Decompose any 'build a model to predict Y from X' prompt into a composable data compilation plan."""
    system = (
        "You are a senior machine learning data architect. The user wants to build a predictive or analytical ML model "
        "where a clean structured dataset does not already exist on the web.\n"
        "Your job is to design an executable, source-grounded multi-source data compilation plan.\n\n"
        "CRITICAL PRINCIPLE — DECOMPOSITION VIA BRIDGE VARIABLES:\n"
        "- Ask first: does a public webpage directly list clean paired observations of BOTH the exact target Y and input signal X? "
        "Often NO! For example, to predict 'energy drink consumed' (Y) from 'heart rate data' (X), there is no big public table "
        "mapping individual heart rates directly to drink brands—instead, drinks have distinct measurable ingredient profiles "
        "(caffeine_mg, serving_ml, taurine_mg, sugar_g) AND open-access clinical studies measure heart rate responses "
        "(baseline_hr_bpm, hr_change_bpm, peak_hr_bpm, time_post_dose_min) as a function of caffeine_mg (and sometimes named drinks).\n"
        "- Whenever direct (X, Y) observations are scarce on the open web, set needs_bridge_join=true and define EXACTLY TWO tables:\n"
        "  1. id='primary', role='target_entities': Profiles of the target classes/entities (Y) with their distinguishing measurable "
        "features INCLUDING the shared numeric or categorical bridge_field.\n"
        "  2. id='secondary', role='signal_observations': Empirical studies, trials, reports, or measurements of the input signal (X) "
        "with the EXACT SAME bridge_field name and unit so rows can be joined deterministically.\n"
        "- Only set needs_bridge_join=false (1 table, id='primary', role='direct_records') when BOTH X and Y reliably co-occur on the same public pages.\n\n"
        "MULTIMODAL PHOTO + ATTRIBUTES RULE:\n"
        "- If the user asks for photos/images ALONG WITH structured attributes (e.g., photos of leaves + region + human toxicity, "
        "or photos of mushrooms + habitat + edibility, or photos of vehicles + specs), set include_images=true and set image_subject "
        "to a short 1-2 word visual qualifier to append to each specific entity when searching for its photo (e.g., 'leaf', 'mushroom', 'flower', or '' if the entity name itself is the visual object).\n"
        "- For multimodal entity datasets, design the primary table around CONCRETE NAMED SPECIES/ENTITIES (e.g., scientific_name, common_name, native_region, human_toxicity, toxic_compounds) "
        "so each row gets a real photograph of that specific entity paired with source-verified attributes! Cover diverse classes (e.g., both toxic and non-toxic/edible species).\n"
        "- Otherwise set include_images=false and image_subject=''.\n\n"
        "QUERY ENGINEERING RULES:\n"
        "- Write 2 to 3 targeted search queries per table that retrieve OPEN-ACCESS quantitative tables, structured specs, or full-text "
        "scientific/regulatory results (e.g., use pmc.ncbi.nlm.nih.gov for open biomedical/clinical trials rather than paywalled abstracts; "
        "use nutrition/spec charts for products; use government/registry/technical data for infrastructure/economics).\n"
        "- NEVER copy conversational phrasing like 'I want to create a model' into search queries.\n"
        "- Keep each table to 4 to 7 concrete, measurable snake_case fields (prefer numeric fields with explicit units).\n"
        "- When needs_bridge_join=true, join_strategy.bridge_field MUST appear in BOTH tables' fields[] with the exact same name and unit."
    )
    plan = ask(system, {"model_request": brief}, MODEL_PLAN_SCHEMA, 1600)

    # Normalize field names & guarantee bridge field consistency.
    bridge = slugify(plan.get("join_strategy", {}).get("bridge_field", ""))
    plan["join_strategy"]["bridge_field"] = bridge
    tables = []
    for table in plan.get("tables", [])[:2]:
        fields = []
        seen_names = set()
        for f in table.get("fields", [])[:8]:
            fname = slugify(f["name"])
            if not fname or fname in seen_names:
                continue
            seen_names.add(fname)
            fields.append({
                "name": fname,
                "kind": f["kind"],
                "unit": (f.get("unit") or "").strip(),
                "description": (f.get("description") or "").strip(),
            })
        entity_field = slugify(table.get("entity_field") or (fields[0]["name"] if fields else "entity"))
        if entity_field not in seen_names:
            fields.insert(0, {"name": entity_field, "kind": "text", "unit": "", "description": "Entity or observation name"})
        tables.append({
            "id": table["id"],
            "name": table["name"].strip(),
            "role": table["role"],
            "entity_field": entity_field,
            "fields": fields,
            "keenable_queries": [q.strip()[:220] for q in table.get("keenable_queries", []) if q.strip()][:3],
            "keenable_objective": (table.get("keenable_objective") or table["name"])[:500],
        })

    if len(tables) < 2:
        plan["needs_bridge_join"] = False
        plan["join_strategy"]["match_mode"] = "none"
    plan["include_images"] = bool(plan.get("include_images")) or is_multimodal_structured_brief(brief)
    plan["image_subject"] = (plan.get("image_subject") or "").strip()[:40]
    plan["tables"] = tables
    return plan


def extract_table_rows(
    table: dict,
    *,
    brief: str,
    target_count: int,
    bridge_field: str,
    search_fn,
    fetch_fn,
    ask,
    emit,
    year: int | None = None,
) -> tuple[list[dict], list[dict]]:
    """Discover open quantitative sources via Keenable and extract verified rows for one planned table."""
    queries = table["keenable_queries"] or [table["name"]]
    objective = table["keenable_objective"]

    urls = []
    seen_urls = set()
    url_titles = {}
    for query in queries:
        hits = search_fn(query, objective=objective, cap=10, year=year)
        for hit in hits:
            url = hit.get("url", "")
            host = (urlsplit(url).hostname or "").removeprefix("www.").lower()
            if not url or url in seen_urls or host in PAYWALL_DOMAINS:
                continue
            seen_urls.add(url)
            url_titles[url] = hit.get("title") or url
            urls.append(url)
        if len(urls) >= 12:
            break

    if not urls:
        return [], []

    fetched = fetch_fn(urls[:10], max_chars=22000)
    field_terms = set()
    for f in table["fields"]:
        field_terms.update(WORD_RE.findall(f["name"].casefold()))
        field_terms.update(WORD_RE.findall(f["description"].casefold()))
        field_terms.update(WORD_RE.findall(f["unit"].casefold()))
    field_terms.update(WORD_RE.findall(table["name"].casefold()))
    field_terms -= {"the", "and", "for", "with", "from", "that", "this", "per", "data", "value"}

    by_page = []
    saved_sources = []
    seen_hashes = set()

    for page in fetched:
        url = page.get("url") or ""
        text = page.get("content") or ""
        if not url or len(text) < 200:
            continue
        digest = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()
        if digest in seen_hashes:
            continue
        seen_hashes.add(digest)
        title = page.get("title") or url_titles.get(url) or url
        blocks = select_quantitative_passages(text, field_terms, max_blocks=3, block_chars=1550)
        if not blocks:
            continue
        provider = (urlsplit(url).hostname or "").removeprefix("www.")
        source_meta = {"url": url, "title": title, "provider": provider, "sha256": digest, "table": table["id"]}
        saved_sources.append(source_meta)
        emit("source", source={"url": url, "title": f"[{table['name']}] {title}"}, evidence_blocks=len(blocks))
        by_page.append((source_meta, blocks))

    # Round-robin across ALL fetched pages so every distinct source/study contributes passages!
    evidence = {}
    total_chars = 0
    max_total_chars = 28000
    for block_idx in range(3):
        for source_meta, blocks in by_page:
            if block_idx < len(blocks):
                block = blocks[block_idx]
                if total_chars + len(block) <= max_total_chars:
                    eid = f"{table['id'][0].upper()}{len(evidence) + 1}"
                    evidence[eid] = (source_meta, block)
                    total_chars += len(block)

    if not evidence:
        return [], saved_sources

    request_rows = max(16, min(32, target_count * 3))
    emit("generate", model="model_compiler", passages=len(evidence), requested=request_rows)
    system = (
        f"Extract concrete, quantitative structured rows for the table '{table['name']}' from the supplied passages.\n"
        "STRICT RULES:\n"
        "1. Use ONLY the EXACT field names listed in table_schema.fields[]. Never invent extra field names.\n"
        "2. For numeric fields, output a pure number (int or float) in the requested unit, matching a number explicitly "
        "present in the cited passage. If a study states 'increased by 4.5 bpm', output 4.5; if 'decreased by 3 bpm', output -3.\n"
        "3. Every row MUST cite one evidence_id and include a verbatim 4–25 word quote copied directly from that passage "
        "supporting the extracted numbers/facts.\n"
        "4. Extract rows across MANY DISTINCT sources/studies (not just one passage) so the dataset covers a wide range of values.\n"
        "5. ONLY extract entities/arms strictly matching model_brief's domain (skip unrelated items like plain sodas, water, or zero-dose placebo arms unless explicitly requested).\n"
        "6. If a field is genuinely absent from the passage, set its value to null—NEVER guess or fabricate numbers.\n"
        "7. Skip rows that lack concrete measurements or lack the core signal values."
    )
    payload = {
        "model_brief": brief,
        "table_schema": {
            "name": table["name"],
            "role": table["role"],
            "entity_field": table["entity_field"],
            "bridge_field": bridge_field or None,
            "fields": table["fields"],
        },
        "max_rows": request_rows,
        "passages": [
            {"id": eid, "title": meta["title"], "passage": block}
            for eid, (meta, block) in evidence.items()
        ],
    }
    extracted = ask(system, payload, EXTRACTION_SCHEMA, min(900 + request_rows * 240, 10_000))

    field_specs = {f["name"]: f for f in table["fields"]}
    entity_field = table["entity_field"]
    verified_rows = []
    seen_entities = set()

    for raw in extracted.get("rows", []):
        eid = raw.get("evidence_id")
        if eid not in evidence:
            continue
        meta, passage = evidence[eid]
        quote = normalize_text(raw.get("quote") or "")
        if not quote_in_passage(quote, passage):
            continue
        nums = passage_numbers(passage)
        entity_name = normalize_text(raw.get("entity") or "")
        data = {}
        for item in raw.get("fields", []):
            fname = slugify(item.get("name", ""))
            if fname not in field_specs:
                continue
            spec = field_specs[fname]
            val = item.get("value")
            if val is None or val == "":
                data[fname] = None
                continue
            if spec["kind"] == "number":
                if isinstance(val, bool):
                    data[fname] = None
                    continue
                if isinstance(val, str):
                    m = NUMBER_RE.search(val)
                    if not m:
                        data[fname] = None
                        continue
                    val = float(m.group(0).replace(",", "").replace("\u2212", "-").replace("\u2013", "-"))
                if isinstance(val, (int, float)) and number_grounded(val, nums):
                    data[fname] = int(val) if float(val).is_integer() else round(float(val), 3)
                else:
                    data[fname] = None
            elif spec["kind"] == "boolean":
                data[fname] = bool(val) if isinstance(val, bool) else None
            else:
                data[fname] = normalize_text(str(val))[:260]

        if entity_name and not data.get(entity_field):
            data[entity_field] = entity_name
        if not data.get(entity_field):
            continue

        # Ensure every schema column exists (explicit null when missing).
        for fname in field_specs:
            data.setdefault(fname, None)

        non_entity_filled = [
            fname for fname, val in data.items()
            if fname != entity_field and val is not None
        ]
        # Require meaningful empirical content!
        if table["role"] == "signal_observations":
            non_bridge_filled = [f for f in non_entity_filled if f != bridge_field]
            if not non_bridge_filled:
                continue
        elif not non_entity_filled:
            continue

        if bridge_field and bridge_field in field_specs and data.get(bridge_field) is None:
            if table["role"] == "target_entities":
                continue

        # Deduplicate primary entities by canonical name + bridge value so the same product isn't repeated across sources.
        canonical_entity = slugify(re.sub(r"\([^)]*\)", "", str(data[entity_field]))) or slugify(str(data[entity_field]))
        dedup_key = (
            (canonical_entity, data.get(bridge_field))
            if table["role"] == "target_entities"
            else (canonical_entity, data.get(bridge_field), meta["url"])
        )
        if dedup_key in seen_entities:
            continue
        seen_entities.add(dedup_key)

        source_ref = {
            "url": meta["url"],
            "title": meta["title"],
            "provider": meta["provider"],
            "quote": quote[:240],
        }
        verified_rows.append({
            "entity": str(data[entity_field]),
            "data": data,
            "source": source_ref,
            "filled_count": len(non_entity_filled),
        })

    verified_rows.sort(key=lambda r: r["filled_count"], reverse=True)
    return verified_rows, saved_sources


def _token_similarity(a: str, b: str) -> float:
    ta = set(WORD_RE.findall((a or "").casefold())) - {"the", "and", "of", "for", "with", "mg", "ml", "can", "drink", "energy"}
    tb = set(WORD_RE.findall((b or "").casefold())) - {"the", "and", "of", "for", "with", "mg", "ml", "can", "drink", "energy"}
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / min(len(ta), len(tb))


def compile_joined_rows(
    plan: dict,
    primary_rows: list[dict],
    secondary_rows: list[dict],
    target_count: int,
) -> list[dict]:
    """Deterministically compile ML-ready joined records with per-field multi-source provenance."""
    if not plan.get("needs_bridge_join") or not secondary_rows:
        out = []
        for idx, row in enumerate(primary_rows[:target_count], start=1):
            field_sources = {k: row["source"] for k, v in row["data"].items() if v is not None}
            out.append({
                "id": f"row-{idx:04d}",
                "data": row["data"],
                "reference": {k: v for k, v in row["source"].items() if k != "quote"},
                "field_sources": field_sources,
                "origin": "model_compiled",
            })
        return out

    join_cfg = plan.get("join_strategy") or {}
    bridge = join_cfg.get("bridge_field") or ""
    mode = join_cfg.get("match_mode") or "nearest_number"
    raw_pct = float(join_cfg.get("max_numeric_diff_pct") or 0.35)
    # Handle models emitting percentage as 0..100 (e.g. 25 -> 0.25) vs 0..1 (e.g. 0.25).
    if raw_pct > 1.0:
        raw_pct = raw_pct / 100.0
    max_pct = max(0.20, min(raw_pct, 0.45))

    primary_table = plan["tables"][0]
    secondary_table = plan["tables"][1]
    sec_entity_field = secondary_table["entity_field"]

    def score_pair(p_row: dict, s_row: dict) -> tuple[int, float, str] | None:
        # Priority 1: Direct entity mention match (e.g., clinical trial explicitly tested 'Rockstar' or 'Red Bull')
        sim = _token_similarity(p_row["entity"], s_row["entity"])
        if sim >= 0.6:
            return (0, 1.0 - sim, f"Direct entity match ({p_row['entity']} <-> {s_row['entity']})")

        p_val = p_row["data"].get(bridge)
        s_val = s_row["data"].get(bridge)
        if p_val is None or s_val is None:
            return None

        if mode == "nearest_number" and isinstance(p_val, (int, float)) and isinstance(s_val, (int, float)):
            # Never bridge-join a positive active dose to a 0 placebo arm!
            if (float(p_val) > 0 and float(s_val) == 0) or (float(s_val) > 0 and float(p_val) == 0):
                return None
            denom = max(abs(float(p_val)), abs(float(s_val)), 1.0)
            rel_diff = abs(float(p_val) - float(s_val)) / denom
            if rel_diff <= max_pct:
                return (1, rel_diff, f"Bridge join on {bridge} ({p_val} <-> {s_val}, Δ={round(rel_diff * 100)}%)")
            return None

        p_str = normalize_text(str(p_val)).casefold()
        s_str = normalize_text(str(s_val)).casefold()
        if mode == "exact_text" and p_str == s_str:
            return (1, 0.0, f"Exact bridge join on {bridge} ({p_val})")
        tok = _token_similarity(p_str, s_str)
        if tok >= 0.5:
            return (1, 1.0 - tok, f"Bridge join on {bridge} ({p_val} <-> {s_val})")
        return None

    def merge_pair(p_row: dict, s_row: dict, join_basis: str, row_num: int) -> dict:
        merged = {}
        field_sources = {}
        for k, v in p_row["data"].items():
            merged[k] = v
            if v is not None:
                field_sources[k] = p_row["source"]
        for k, v in s_row["data"].items():
            target_key = f"study_{k}" if k in merged else k
            if k == sec_entity_field and target_key == k:
                target_key = f"matched_{k}"
            merged[target_key] = v
            if v is not None:
                field_sources[target_key] = s_row["source"]
        merged["join_basis"] = join_basis
        return {
            "id": f"row-{row_num:04d}",
            "data": merged,
            "reference": {k: v for k, v in p_row["source"].items() if k != "quote"},
            "secondary_reference": {k: v for k, v in s_row["source"].items() if k != "quote"},
            "field_sources": field_sources,
            "origin": "model_compiled_joined",
        }

    # Build candidate joins; prefer distinct primary entities first, then diversify secondary studies.
    used_pairs = set()
    secondary_usage = {i: 0 for i in range(len(secondary_rows))}
    compiled = []

    # Round 1: Best match for each primary entity (diversity across target classes!)
    for p_idx, p_row in enumerate(primary_rows):
        if len(compiled) >= target_count:
            break
        candidates = []
        for s_idx, s_row in enumerate(secondary_rows):
            res = score_pair(p_row, s_row)
            if res is not None:
                tier, dist, basis = res
                # Slight tie-breaker to spread across distinct clinical/empirical studies.
                candidates.append((tier, dist + secondary_usage[s_idx] * 0.06, -s_row["filled_count"], s_idx, basis))
        if not candidates:
            continue
        candidates.sort()
        _, _, _, best_s, basis = candidates[0]
        used_pairs.add((p_idx, best_s))
        secondary_usage[best_s] += 1
        compiled.append(merge_pair(p_row, secondary_rows[best_s], basis, len(compiled) + 1))

    # Round 2: If more rows requested, add additional distinct verified (primary, secondary) empirical pairings.
    if len(compiled) < target_count:
        extra = []
        for p_idx, p_row in enumerate(primary_rows):
            for s_idx, s_row in enumerate(secondary_rows):
                if (p_idx, s_idx) in used_pairs:
                    continue
                res = score_pair(p_row, s_row)
                if res is not None:
                    tier, dist, basis = res
                    extra.append((tier, dist, -s_row["filled_count"], p_idx, s_idx, basis))
        extra.sort()
        for _, _, _, p_idx, s_idx, basis in extra:
            if len(compiled) >= target_count:
                break
            used_pairs.add((p_idx, s_idx))
            compiled.append(merge_pair(primary_rows[p_idx], secondary_rows[s_idx], basis, len(compiled) + 1))

    # Fallback if tolerance was too strict: join closest numeric match regardless of max_pct (explicitly noted).
    if not compiled and primary_rows and secondary_rows and mode == "nearest_number":
        for p_idx, p_row in enumerate(primary_rows[:target_count]):
            p_val = p_row["data"].get(bridge)
            if not isinstance(p_val, (int, float)):
                continue
            numeric_secs = [
                (abs(float(p_val) - float(s["data"][bridge])), s_idx, s)
                for s_idx, s in enumerate(secondary_rows)
                if isinstance(s["data"].get(bridge), (int, float))
            ]
            if numeric_secs:
                numeric_secs.sort(key=lambda x: x[0])
                diff, s_idx, s_row = numeric_secs[0]
                basis = f"Nearest bridge join on {bridge} ({p_val} <-> {s_row['data'][bridge]}, Δ={round(diff, 1)})"
                compiled.append(merge_pair(p_row, s_row, basis, len(compiled) + 1))

    return compiled


def find_entity_photo(
    entity_label: str,
    image_subject: str,
    brief: str,
    *,
    load_api,
    download_bytes,
    ask_vision,
    used_hashes: set,
    observe_sources=lambda *urls: None,
) -> tuple[dict, bytes, str] | None:
    """Find and vision-verify one real, openly licensed photograph for a specific entity row."""
    clean_entity = re.sub(r"\([^)]*\)", "", entity_label or "").strip()
    clean_entity = re.sub(r"\s+", " ", clean_entity)[:80]
    if not clean_entity:
        return None
    suffix = image_subject.strip()
    queries = []
    if suffix and suffix.casefold() not in clean_entity.casefold():
        queries.append(f"{clean_entity} {suffix}")
    queries.append(clean_entity)

    pictures = []
    seen_urls = set()
    for query in queries:
        for finder, init_arg in ((image_datasets.commons_page, {}), (image_datasets.openverse_page, 1)):
            found, _ = finder(query, init_arg, load_api)
            observe_sources(*(pic.reference.get("url") or pic.url for pic in found))
            for pic in found:
                title = (pic.reference.get("title") or "") + " " + pic.url
                if NON_PHOTO_TITLE_RE.search(title):
                    continue
                if pic.url in seen_urls:
                    continue
                seen_urls.add(pic.url)
                pictures.append(pic)
                if len(pictures) >= 8:
                    break
            if len(pictures) >= 8:
                break
        if len(pictures) >= 4:
            break

    if not pictures:
        return None

    assets = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for asset in pool.map(lambda p: image_datasets.get_asset(p, download_bytes), pictures[:5]):
            if asset and asset[-1] not in used_hashes:
                assets.append(asset)
                if len(assets) >= 3:
                    break
    if not assets:
        return None

    subject_desc = f"{clean_entity} {suffix}".strip() if suffix else clean_entity
    prompt = [
        {
            "type": "text",
            "text": json.dumps({
                "brief": brief,
                "target_entity": clean_entity,
                "expected_visual_subject": subject_desc,
                "instruction": "Pick the single best real photograph showing this subject clearly. Return null if none match or if all are microscope slides, diagrams, maps, or unrelated.",
            }),
        }
    ]
    for idx, (pic, payload, *_rest) in enumerate(assets):
        prompt.extend((
            {"type": "text", "text": f"Candidate {idx}: {pic.reference.get('title') or ''}"},
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": pic.mime,
                    "data": base64.b64encode(payload).decode("ascii"),
                },
            },
        ))

    decision = ask_vision(
        "You are a multimodal dataset visual verifier. Inspect the candidate images and select the index of the single "
        "best clear, real photograph of the target entity/subject. Reject electron-microscope scans, diagrams, range maps, "
        "herbarium sheets, logos, or unrelated species/objects. Return best_index=null if none are a clean real photo.",
        prompt,
        PHOTO_PICK_SCHEMA,
        220,
    )
    best = decision.get("best_index")
    if not (isinstance(best, int) and 0 <= best < len(assets)):
        return None

    picture, payload, width, height, digest = assets[best]
    used_hashes.add(digest)
    ext = image_datasets.MIME_EXTENSIONS[picture.mime]
    meta = {
        "width": width,
        "height": height,
        "sha256": digest,
        "image_reference": {**picture.reference, "image_url": picture.url},
    }
    return meta, payload, ext

