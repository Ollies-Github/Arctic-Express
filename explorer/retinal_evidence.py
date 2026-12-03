"""Recheck the reviewed sections of the IDRiD publisher's dataset description."""

import hashlib
import re

PUBLISHER = "https://idrid.grand-challenge.org/Data/"


def sections(markdown):
    pieces = re.split(
        r"(?m)^\|\s*\|\s*\n\|---\|\s*\n\|\s*\*\*\s*(.+?)\s*\*\*\s*\|[ \t]*$", markdown
    )
    return {
        title: " ".join(body.split())
        for title, body in zip(pieces[1::2], pieces[2::2])
        if pieces[1::2].count(title) == 1
    }


# These digests identify normalized, manually reviewed publisher sections.
# An edit to one section only invalidates the claim based on that section.
REVIEWED = (
    (
        "Image type",
        "Fundus Camera Specifications",
        "68883aa6b5e24189",
        "Color fundus photographs in JPEG format.",
        "digital fundus camera",
        None,
    ),
    (
        "Image-level labels",
        "Image Level Grading",
        "c299520fa4e6cb64",
        "Experts graded 516 images. Grades are available in a CSV.",
        "Grading for all images",
        None,
    ),
    (
        "Pixel-level labels",
        "Pixel Level Annotated Data",
        "8f3b12325603a400",
        "The segmentation task covers 81 images. Mask availability varies by lesion.",
        "binary masks",
        None,
    ),
    (
        "Download route",
        "Data Download Link",
        "8e7fb14e4646f8b0",
        "The authors direct users to IEEE DataPort.",
        "IEEE Dataport Repository",
        "https://ieee-dataport.org/open-access/indian-diabetic-retinopathy-image-dataset-idrid",
    ),
    (
        "Stated usage terms",
        "License",
        "342a696b0c623ab9",
        "The authors identify CC BY 4.0 as the license for this work.",
        "Creative Commons Attribution 4.0",
        "https://creativecommons.org/licenses/by/4.0/",
    ),
)


def retinal_facts(content, *, current=True):
    observed = sections(content)
    facts = []
    for field, section, digest, summary, excerpt, target in REVIEWED:
        text = observed.get(section, "")
        confirmed = current and hashlib.sha256(text.encode()).hexdigest().startswith(
            digest
        )
        fact = dict(
            field=field,
            section=section,
            source=PUBLISHER,
            status="Documented" if confirmed else "Needs confirmation",
        )
        if confirmed:
            fact.update(summary=summary, excerpt=excerpt)
            if target:
                fact["target"] = target
        else:
            fact["summary"] = (
                "Review the current publisher section before using this requirement."
            )
        facts.append(fact)
    facts.append(
        dict(
            field="Acquisition month",
            status="Needs confirmation",
            summary="The three matched photos have no verified acquisition month in the manifest. Request image-level dates.",
            source=PUBLISHER,
        )
    )
    return facts
