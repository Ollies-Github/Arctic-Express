"""Named, offline joins available in the conversational builder."""

import json
import re
from pathlib import Path

import launch_study

CATALOG = Path(__file__).parent / "explorer" / "public" / "catalog.json"
RECIPES = {
    "launch": (launch_study.BRIEF, launch_study.JOIN),
    "fmri": ("Join Haxby fMRI volumes with stimulus events",
             "Participant 1, run 01. Match each event to the acquisition windows it overlaps."),
    "county": ("Join Alabama air quality with asthma prevalence in 2022",
               "Match EPA annual AQI to CDC adult asthma prevalence by state, county name and year. Retain the CDC county FIPS."),
    "rail": ("Join Rovaniemi train arrivals with station metadata",
             "Match train 265 arrival records to Rovaniemi station metadata by station code."),
}


# Match whole phrases so a requested date, extra source or exclusion is never
# swallowed by the local shortcut.
SOURCE_PAIRS = {
    "fmri": (r"(?:haxby )?(?:fmri|bold) (?:volumes|scans)", r"(?:visual )?stimulus (?:events|timings|labels)"),
    "county": (r"alabama (?:air quality|aqi)", r"(?:adult )?asthma prevalence"),
    "rail": (r"rovaniemi (?:train |rail )?arrivals", r"station (?:metadata|codes|details)"),
}


def recipe_for(brief):
    text = " ".join(brief.casefold().split()).strip(" .?!")
    text = re.sub(r"^(?:(?:can|could|would) you |please )", "", text)
    if text == launch_study.BRIEF.casefold():
        return "launch"
    text = re.sub(r"^(?:please )?(?:join|combine|merge|match|link) ", "", text)
    for recipe, (left, right) in SOURCE_PAIRS.items():
        year = r"(?: (?:in|for) 2022)?" if recipe == "county" else ""
        for first, second in ((left, right), (right, left)):
            if re.fullmatch(rf"{first} (?:with|to|and) {second}{year}", text):
                return recipe
    return None


def materialize(key, stimulus=None):
    if key == "launch":
        return launch_study.materialize()
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    title, join = RECIPES[key]
    sources = [{"url": url} for url in catalog["sources"][key]]
    records = catalog["records"][key]
    if stimulus:
        records = [row for row in records if any(e["stimulus"] == stimulus for e in row["events"])]
    rows = []
    for row in records:
        values = {k: v for k, v in row.items() if k != "source"}
        if key == "fmri":
            values["window_start_seconds"] = float(values.pop("anchor"))
            values["window_end_seconds"] = values["window_start_seconds"] + catalog["fmri_run"]["tr_seconds"]
        if key == "county":
            values["county_fips"] = values.pop("id")
            values["county_name"] = values.pop("anchor")
            values["adult_asthma_crude_prevalence_pct"] = values.pop("value")
        rows.append({"data": values, "reference": {"url": row["source"], "title": title}})
    metadata = {"recipe": key, "join": join, "matching_rows": len(rows), "stimulus": stimulus}
    if key == "fmri":
        metadata["run"] = catalog["fmri_run"]
    return rows, sources, metadata


def stimulus_filter(message):
    match = re.fullmatch(r"(?:keep |show )?(?:only |just )(faces?|cats?|houses?|bottles?|chairs?|shoes?|scissors|scrambledpix)(?: volumes?)?[.!?]?",
                         message.strip(), re.I)
    if match:
        name = match[1].casefold()
        return name if name == "scissors" else name.removesuffix("s")
