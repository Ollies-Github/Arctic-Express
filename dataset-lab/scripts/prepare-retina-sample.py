"""Extract a stratified RetinaMNIST preview from the verified publisher archive.

Requires NumPy and Pillow. Pass the local retinamnist_128.npz path as the
sole argument. The full archive stays outside the site repository.
"""

import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "public" / "retina"
RECORD_URL = "https://zenodo.org/records/10519652"
ARCHIVE_URL = RECORD_URL + "/files/retinamnist_128.npz?download=1"
ARCHIVE_MD5 = "e48e916a24454daf90583d4e6efb1a18"
SPLIT_SIZES = {"train": 1080, "val": 120, "test": 400}
GRADE_LABELS = (
    "No apparent retinopathy",
    "Mild nonproliferative retinopathy",
    "Moderate nonproliferative retinopathy",
    "Severe nonproliferative retinopathy",
    "Proliferative retinopathy",
)


def checksum(path: Path, algorithm: str) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, algorithm).hexdigest()


def label_rows(grades_by_split) -> list[tuple[str, int, int, str]]:
    return [
        (split, index, int(grade), f"{split}_images")
        for split, grades in grades_by_split.items()
        for index, grade in enumerate(grades)
    ]


def extract(archive_path: Path) -> dict:
    observed_md5 = checksum(archive_path, "md5")
    if observed_md5 != ARCHIVE_MD5:
        raise ValueError("The archive does not match the publisher's RetinaMNIST 128px checksum")

    with (ROOT / "public" / "shop" / "retina.csv").open(newline="", encoding="utf-8") as file:
        index_rows = [
            (row["split"], int(row["image_index"]), int(row["grade"]), row["array"])
            for row in csv.DictReader(file)
        ]

    with np.load(archive_path, allow_pickle=False) as archive:
        grades_by_split = {
            split: archive[f"{split}_labels"].reshape(-1) for split in SPLIT_SIZES
        }
        for split, grades in grades_by_split.items():
            if grades.shape != (SPLIT_SIZES[split],) or not set(grades) <= set(range(5)):
                raise ValueError(f"{split} does not contain the expected ordinal labels")
        if label_rows(grades_by_split) != index_rows:
            raise ValueError("The site index and publisher archive disagree on the original labels")
        OUTPUT.mkdir(parents=True, exist_ok=True)
        counts = {}
        samples = []
        for split, size in SPLIT_SIZES.items():
            images = archive[f"{split}_images"]
            grades = grades_by_split[split]
            if images.shape != (size, 128, 128, 3) or images.dtype != np.uint8:
                raise ValueError(f"{split} does not contain the expected 128 × 128 RGB images")
            counts[split] = np.bincount(grades, minlength=5).tolist()
            for grade in range(len(GRADE_LABELS)):
                indices = np.flatnonzero(grades == grade)
                positions = np.linspace(0, len(indices) - 1, min(4, len(indices)), dtype=int)
                for position in positions:
                    index = int(indices[position])
                    image_id = f"{split}-{index:04d}"
                    filename = f"{image_id}.webp"
                    preview = OUTPUT / filename
                    Image.fromarray(images[index]).save(preview, format="WEBP", lossless=True, method=6)
                    with Image.open(preview) as reopened:
                        if not np.array_equal(np.asarray(reopened), images[index]):
                            raise ValueError(f"Exported preview {filename} differs from its source pixels")
                    samples.append({
                        "id": image_id,
                        "split": split,
                        "index": index,
                        "grade": grade,
                        "src": "/retina/" + filename,
                        "sha256": checksum(preview, "sha256"),
                    })

    return {
        "dataset": "RetinaMNIST",
        "sources": {
            "record": RECORD_URL,
            "archive": ARCHIVE_URL,
            "labels": "https://github.com/MedMNIST/MedMNIST/blob/main/medmnist/info.py",
            "paper": "https://doi.org/10.1038/s41597-022-01721-8",
            "originalPaper": "https://doi.org/10.1016/j.patter.2022.100512",
            "archiveMd5": observed_md5,
            "archiveSha256": checksum(archive_path, "sha256"),
            "archiveBytes": archive_path.stat().st_size,
        },
        "license": {
            "name": "CC BY 4.0",
            "url": "https://creativecommons.org/licenses/by/4.0/",
            "credit": (
                "RetinaMNIST by Jiancheng Yang et al. (MedMNIST+), derived from DeepDRiD "
                "by Ruhan Liu et al. Arctic Dataset Lab selected and losslessly re-encoded the previews."
            ),
        },
        "imageWidth": 128,
        "imageHeight": 128,
        "counts": {
            "total": sum(SPLIT_SIZES.values()),
            "splits": SPLIT_SIZES,
            "grades": [sum(values) for values in zip(*counts.values())],
            "bySplit": counts,
        },
        "grades": [
            {"value": value, "label": label} for value, label in enumerate(GRADE_LABELS)
        ],
        "selection": "Up to four images per grade within each original split, spaced by array index.",
        "usage": "The release supports research and education. It is not intended for clinical use.",
        "samples": samples,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path)
    args = parser.parse_args()
    manifest = extract(args.archive)
    path = ROOT / "lib" / "retina-sample.json"
    path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Verified {manifest['counts']['total']} labels, extracted {len(manifest['samples'])} previews.")


if __name__ == "__main__":
    main()
