"""Read reusable data from the Hugging Face Hub and Dataset Viewer APIs."""

from __future__ import annotations

import itertools
import re
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from urllib.parse import quote, urlencode

HUB = "https://huggingface.co"
VIEWER = "https://datasets-server.huggingface.co"
LICENSES = {
    "apache-2.0", "bsd-2-clause", "bsd-3-clause", "cc-by-3.0", "cc-by-4.0",
    "cc0-1.0", "mit", "odc-by", "pddl", "unlicense",
}
SLUG = r"[A-Za-z0-9][A-Za-z0-9_.-]*/[A-Za-z0-9][A-Za-z0-9_.-]*"
STOP = set(
    "add about answer answers and build both combine create data dataset datasets examples existing fields find for from get"
    " ground include into keep large make more need numbers of only positive negative question questions records rows"
    " sources subset the this to train training two use using want with worked".split()
)


@dataclass(frozen=True)
class Dataset:
    slug: str
    license: str
    config: str
    split: str
    revision: str | None = None

    def reference(self) -> dict:
        return {
            "url": f"{HUB}/datasets/{self.slug}", "title": self.slug, "provider": "Hugging Face",
            "license": self.license, "config": self.config, "split": self.split,
            "catalog_revision": self.revision,
        }


def dataset_ids(brief: str) -> list[str]:
    specified = re.findall(rf"(?:huggingface\.co/datasets/|\bhf:|\bfrom\s+|\band\s+)({SLUG})", brief, re.I)
    return list(dict.fromkeys(name.rstrip(".") for name in specified))[:6]


def vocabulary(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]{2,}", text.casefold())) - STOP


def candidates(brief, load):
    names = dataset_ids(brief)
    if names:
        return names
    if re.search(r"\bgsm8k\b", brief, re.I):
        return ["openai/gsm8k"]
    if re.search(r"\bsvamp\b", brief, re.I):
        return ["ChilleD/SVAMP"]
    if re.search(r"\b(?:math|arithmetic) word problems\b", brief, re.I):
        return ["openai/gsm8k", "ChilleD/SVAMP"]

    phrase = re.search(r"\b(?:about|on|for)\s+([^,.;!?]+)", brief, re.I)
    words = list(dict.fromkeys(re.findall(r"[a-z0-9]{2,}", (phrase.group(1) if phrase else brief).casefold())))
    words = [word for word in words if word not in STOP and not word.isdecimal()][:5]
    if not words:
        return []
    queries = list(dict.fromkeys([" ".join(words), words[0]]))
    with ThreadPoolExecutor(max_workers=len(queries)) as pool:
        listings = pool.map(lambda search: load(
            f"{HUB}/api/datasets?" + urlencode({"search": search, "limit": 16, "sort": "downloads", "direction": -1}),
        ), queries)
        selected = {}
        for listing in listings:
            for item in listing or []:
                slug = item.get("id", "")
                tokens = vocabulary(slug.split("/")[-1])
                # Require the subject in the dataset title. Usernames and incidental tags do not establish relevance.
                if re.fullmatch(SLUG, slug) and words[0] in tokens and len(tokens.intersection(words)) >= min(len(words), 2):
                    selected.setdefault(slug, item)
    return list(selected)[:4]


def resolve_dataset(slug, load, split_name=None, config_name=None):
    if not re.fullmatch(SLUG, slug):
        return None
    metadata = load(f"{HUB}/api/datasets/{quote(slug, safe='/')}") or {}
    if metadata.get("private") or metadata.get("gated"):
        return None
    declared = metadata.get("cardData", {}).get("license", [])
    if isinstance(declared, str):
        declared = [declared]
    if not declared:
        declared = [tag.removeprefix("license:") for tag in metadata.get("tags", []) if tag.startswith("license:")]
    # Preserve declared attribution. Require all listed licenses to support reuse.
    if not declared or any(license_name not in LICENSES for license_name in declared):
        return None
    splits = (load(f"{VIEWER}/splits?{urlencode({'dataset': slug})}") or {}).get("splits", [])
    splits = [
        item for item in splits
        if (not split_name or item.get("split") == split_name)
        and (not config_name or item.get("config") == config_name)
    ]
    if not splits:
        return None
    selected = min(splits, key=lambda row: (
        {"train": 0, "test": 1, "validation": 2}.get(row["split"], 3),
        row["config"] not in {"main", "default"},
    ))
    return Dataset(slug, ", ".join(sorted(set(declared))), selected["config"], selected["split"], metadata.get("sha"))


def read_page(dataset: Dataset, offset: int, length: int, load):
    params = {
        "dataset": dataset.slug, "config": dataset.config, "split": dataset.split,
        "offset": offset, "length": length,
    }
    return load(f"{VIEWER}/rows?{urlencode(params)}") or {}


def dataset_pages(brief: str, count: int, load, emit):
    names = candidates(brief, load)
    if not names:
        return
    split_match = re.search(r"\b(train|test|validation)\s+split\b", brief, re.I)
    config_match = re.search(r"\bconfig(?:uration)?\s+([\w.-]+)", brief, re.I)
    with ThreadPoolExecutor(max_workers=min(6, len(names))) as pool:
        datasets = [
            dataset for dataset in pool.map(
                lambda slug: resolve_dataset(slug, load, split_match.group(1).lower() if split_match else None,
                                             config_match.group(1) if config_match else None),
                names,
            ) if dataset
        ]
        for dataset in datasets:
            emit("dataset_source", source=dataset.reference())

        offsets = {dataset: 0 for dataset in datasets}
        while offsets:
            length = min(100, max(1, (count + len(offsets) - 1) // len(offsets)))
            current = list(offsets.items())
            pages = list(pool.map(lambda item: read_page(item[0], item[1], length, load), current))
            chunks = []
            for (dataset, offset), response in zip(current, pages):
                items = response.get("rows", [])
                next_offset = offset + len(items)
                total = response.get("num_rows_total") or next_offset
                if len(items) >= length and next_offset < total:
                    offsets[dataset] = next_offset
                else:
                    del offsets[dataset]
                chunks.append([(dataset, item) for item in items if not item.get("truncated_cells")])
            for group in itertools.zip_longest(*chunks):
                for pair in group:
                    if pair is not None:
                        yield pair


def normalize(row: dict) -> dict:
    question = row.get("question", row.get("Question"))
    if isinstance(question, str) and isinstance(row.get("Body"), str):
        question = f"{row['Body'].strip()} {question.strip()}"
    answer = row.get("answer", row.get("Answer"))
    if isinstance(question, str) and isinstance(answer, (str, int, float)):
        return {"question": question.strip(), "answer": str(answer)}
    return {"data": row}
