"""Collect, verify and bundle reusable photographs via structured APIs."""

from __future__ import annotations

import base64
import hashlib
import html
import json
import re
import struct
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from urllib.parse import urlencode, urlsplit

COMMONS_API = "https://commons.wikimedia.org/w/api.php"
OPENVERSE_API = "https://api.openverse.org/v1/images/"
IMAGE_HOSTS = {"upload.wikimedia.org", "thumb.wikimedia.org", "live.staticflickr.com"}
MIME_EXTENSIONS = {"image/jpeg": "jpg", "image/png": "png"}
VISION_BATCH = 12

PLAN_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {
        "classes": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "properties": {"label": {"type": "string"}, "query": {"type": "string"}},
            "required": ["label", "query"],
        }},
        "require_all": {"type": "boolean"},
    },
    "required": ["classes", "require_all"],
}
IMAGE_REVIEW_SCHEMA = {
    "type": "object", "additionalProperties": False,
    "properties": {"accepted": {"type": "array", "items": {"type": "integer"}}},
    "required": ["accepted"],
}


@dataclass(frozen=True)
class Picture:
    url: str
    reference: dict
    mime: str


def wants_images(brief: str) -> bool:
    return bool(re.search(
        r"\b(?:images?|photos?|photographs?|pictures?)\s+(?:dataset|of|with|showing|containing|featuring)\b"
        r"|\b(?:dataset|collection)\s+of\s+(?:(?:labeled|labelled|real|public)\s+)*(?:images|photos|photographs|pictures)\b",
        brief, re.I,
    ))


def safe_image_url(url) -> bool:
    if not isinstance(url, str):
        return False
    try:
        parsed = urlsplit(url)
        return (parsed.scheme == "https" and parsed.hostname in IMAGE_HOSTS
                and not parsed.username and not parsed.password and parsed.port in (None, 443))
    except ValueError:
        return False


def plain_text(markup):
    return " ".join(html.unescape(re.sub(r"<[^>]*>", " ", markup or "")).split())[:300]


def commons_page(query, continuation, load):
    params = {
        "action": "query", "format": "json", "formatversion": 2,
        "generator": "search", "gsrnamespace": 6, "gsrlimit": 24, "gsrsearch": query,
        "prop": "imageinfo", "iiprop": "url|mime|extmetadata|size", "iiurlwidth": 640,
        **continuation,
    }
    response = load(f"{COMMONS_API}?{urlencode(params)}")
    if not response:
        return [], None
    photos = []
    for page in response.get("query", {}).get("pages", []):
        info = next(iter(page.get("imageinfo", [])), {})
        metadata = {k: v.get("value", "") for k, v in info.get("extmetadata", {}).items()}
        license_name = plain_text(metadata.get("LicenseShortName"))
        if not re.fullmatch(r"CC BY(?:-SA)? [1-4]\.\d(?: [\w -]+)?|CC0(?: 1\.0)?|Public domain",
                            license_name, re.I):
            continue
        url = info.get("thumburl") or info.get("url")
        mime = info.get("mime")
        if mime not in MIME_EXTENSIONS or not safe_image_url(url):
            continue
        photos.append(Picture(url, {
            "provider": "Wikimedia Commons", "url": info.get("descriptionurl"),
            "title": page.get("title"), "license": license_name,
            "license_url": metadata.get("LicenseUrl"), "creator": plain_text(metadata.get("Artist")),
        }, mime))
    return photos, response.get("continue")


def openverse_page(query, page, load):
    params = {"q": query, "page_size": 24, "page": page, "license": "by,by-sa,cc0,pdm"}
    response = load(f"{OPENVERSE_API}?{urlencode(params)}")
    if not response:
        return [], None
    photos = []
    for item in response.get("results", []):
        url = item.get("url")
        license_code = item.get("license")
        if not safe_image_url(url) or license_code not in {"by", "by-sa", "cc0", "pdm"}:
            continue
        suffix = urlsplit(url).path.lower().rsplit(".", 1)[-1]
        mime = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png"}.get(suffix)
        if not mime:
            continue
        license_label = {"by": "CC BY", "by-sa": "CC BY-SA", "cc0": "CC0", "pdm": "Public domain"}[license_code]
        if item.get("license_version") and license_code in {"by", "by-sa"}:
            license_label += " " + str(item["license_version"])
        photos.append(Picture(url, {
            "provider": f"Openverse / {item.get('source') or 'original publisher'}",
            "url": item.get("foreign_landing_url"), "title": item.get("title"),
            "license": license_label, "license_url": item.get("license_url"),
            "creator": plain_text(item.get("creator")),
        }, mime))
    return photos, response.get("results") and page + 1 if page < 5 else None


def dimensions(payload: bytes, mime: str) -> tuple[int, int]:
    if mime == "image/png" and len(payload) >= 24 and payload.startswith(b"\x89PNG\r\n\x1a\n") and payload[12:16] == b"IHDR":
        return struct.unpack(">II", payload[16:24])
    if mime != "image/jpeg" or not payload.startswith(b"\xff\xd8"):
        return 0, 0
    position = 2
    sof = {0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF}
    while position + 9 < len(payload) and payload[position] == 0xFF:
        marker = payload[position + 1]
        if marker == 0xFF:
            position += 1
            continue
        length = int.from_bytes(payload[position + 2:position + 4], "big")
        if marker in sof and length >= 7:
            height, width = struct.unpack(">HH", payload[position + 5:position + 9])
            return width, height
        if marker in {0xDA, 0xD9} or length < 2:
            break
        position += 2 + length
    return 0, 0


def get_asset(picture, download):
    payload = download(picture.url)
    if not payload:
        return None
    width, height = dimensions(payload, picture.mime)
    if not (140 <= width <= 4100 and 140 <= height <= 4100):
        return None
    return picture, payload, width, height, hashlib.sha256(payload).hexdigest()


def class_queries(label, query, extending=False):
    seed = query.strip()[:170]
    if re.search(r"\bmonster\b", label + " " + seed, re.I):
        basic = [seed, "Monster Energy drink can", "Monster Energy Ultra can"]
        variations = ["intitle:\"Monster Energy\"", "canette Monster Energy", "lata Monster Energy",
                      "Monster Energy Dose", "Monster Energy Zero Ultra can", "Monster Energy 缶"]
        return list(dict.fromkeys(variations + basic if extending else basic + variations))
    if label.casefold() == "dog":
        return list(dict.fromkeys([seed, "dog pet photograph", "domestic dog"]))
    return list(dict.fromkeys([seed, f"{label} photograph"]))


def candidate_images(queries, pool, load, reviewed_urls):
    searches = [(search, query, initial) for query in queries for search, initial in (
        (commons_page, {}), (openverse_page, 1),
    )]
    for _ in range(5):
        if not searches:
            break
        next_searches = []
        pages = pool.map(lambda args: args[0](args[1], args[2], load), searches)
        found = []
        for (search, query, _), (pictures, continuation) in zip(searches, pages):
            found.append(iter(pictures))
            if continuation:
                next_searches.append((search, query, continuation))
        while found:
            rested = []
            for iterator in found:
                picture = next(iterator, None)
                if picture:
                    rested.append(iterator)
                    source = picture.reference.get("url") or picture.url
                    if source not in reviewed_urls:
                        reviewed_urls.add(source)
                        yield picture
            found = rested
        searches = next_searches


def image_review(brief, labels, assets, ask):
    prompt = [
        {"type": "text", "text": json.dumps({"brief": brief, "must_show_all_of": labels})}
    ]
    for index, (picture, payload, *_rest) in enumerate(assets):
        prompt.extend((
            {"type": "text", "text": f"Image index {index}"},
            {"type": "image", "source": {"type": "base64", "media_type": picture.mime,
                                         "data": base64.b64encode(payload).decode("ascii")}},
        ))
    result = ask(
        "Select the indexes of photographs that clearly show every required object. Judge by the visible image. "
        "Check that the requested subject is recognizable rather than tiny, obscured, incidental, a logo, or a drawing. "
        "If the class is a Monster Energy can, require the actual branded beverage container visible in the photograph. "
        "Reject ambiguous images and redundant near-identical views within the batch. Return only supported indexes.",
        prompt, IMAGE_REVIEW_SCHEMA, 350,
    )
    return {i for i in result.get("accepted", []) if type(i) is int and 0 <= i < len(assets)}


def collect(brief, count, load, download, ask, emit, state, previous=None, *, observe_sources=lambda *urls: None):
    plan = ask(
        "Interpret the requested real-photo dataset. Infer up to six class labels plus short image-search queries. "
        "Resolve 'cans of Monster' to cans of the Monster Energy beverage. Use singular labels. "
        "Set require_all only if the user explicitly wants all objects together in every image; otherwise make "
        "separate label classes. Do not silently drop a clearly requested class.",
        json.dumps({"brief": brief, "reuse_labels": previous[1].get("labels", []) if previous else [],
                    "label_instruction": "When reuse_labels is present, use those exact spellings."}),
        PLAN_SCHEMA, 500,
    )
    classes = list({row["label"].strip(): row["query"].strip() for row in plan.get("classes", [])[:6]
                    if row.get("label") and row.get("query")}.items())
    if not classes:
        return
    require_all = bool(plan.get("require_all"))
    state["labels"] = [label for label, _ in classes]
    state["require_all_labels"] = require_all
    if require_all:
        combined = " ".join(query for _, query in classes)
        tasks = [([label for label, _ in classes], [combined], count)]
    else:
        whole, remainder = divmod(count, len(classes))
        tasks = [([label], class_queries(label, query, previous is not None), whole + int(i < remainder))
                 for i, (label, query) in enumerate(classes)]

    fingerprints = set()
    state["image_counts"] = {}
    state["reused_images"] = 0
    with ThreadPoolExecutor(max_workers=6) as pool:
        for labels, queries, quota in tasks:
            remaining = quota
            if remaining == 0:
                continue
            reviewed_urls = set()
            label_key = " + ".join(labels)
            state["image_counts"][label_key] = 0
            if previous:
                root, _ = previous
                with (root / "dataset.jsonl").open(encoding="utf-8") as file:
                    for line in file:
                        row = json.loads(line)
                        name = row.get("image", "")
                        if [label.casefold() for label in row.get("labels", [])] != [label.casefold() for label in labels]:
                            continue
                        if not re.fullmatch(r"images/row-\d{4,6}\.(?:jpg|png)", name):
                            continue
                        payload = (root / name).read_bytes()
                        digest = hashlib.sha256(payload).hexdigest()
                        if digest != row["sha256"] or digest in fingerprints:
                            continue
                        fingerprints.add(digest)
                        reviewed_urls.add(row["reference"].get("url"))
                        state["reused_images"] += 1
                        state["image_counts"][label_key] += 1
                        yield {key: value for key, value in row.items() if key not in {"id", "image"}} | {
                            "labels": labels, "extension": name.rsplit(".", 1)[-1],
                        }, payload
                        remaining -= 1
                        if remaining == 0:
                            break
            if remaining == 0:
                continue
            emit("image_search", labels=labels, requested=quota)
            # Let a candidate rejected for one class be considered for another class.
            candidates = candidate_images(queries, pool, load, reviewed_urls)
            while remaining:
                cap = min(VISION_BATCH, max(4, remaining * 2))
                pictures = [picture for _, picture in zip(range(cap), candidates)]
                if not pictures:
                    break
                observe_sources(*(picture.reference.get("url") or picture.url for picture in pictures))
                ready = []
                reviewed_in_batch = set()
                for asset in pool.map(lambda picture: get_asset(picture, download), pictures):
                    if asset and asset[-1] not in fingerprints and asset[-1] not in reviewed_in_batch:
                        reviewed_in_batch.add(asset[-1])
                        ready.append(asset)
                if not ready:
                    continue
                emit("image_review", count=len(ready), labels=labels)
                chosen = image_review(brief, labels, ready, ask)
                for index in sorted(chosen):
                    picture, payload, width, height, digest = ready[index]
                    fingerprints.add(digest)
                    state["image_counts"][label_key] += 1
                    yield {"labels": labels, "reference": picture.reference,
                           "width": width, "height": height, "sha256": digest,
                           "extension": MIME_EXTENSIONS[picture.mime]}, payload
                    remaining -= 1
                    if remaining == 0:
                        break
