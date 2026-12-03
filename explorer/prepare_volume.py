"""Build the display volume in RAS coordinates from the pinned ON-Harmony T1."""

import gzip
import hashlib
import json
import re
import struct
from pathlib import Path
from urllib.request import urlopen

import numpy as np
from scipy.ndimage import affine_transform

ROOT = Path(__file__).resolve().parent / "public"


def build(subject, stem, manifest_name):
    rel = f"{subject}/ses-NOT1ACH001/anat/{subject}_ses-NOT1ACH001_T1w.nii.gz"
    reference = (
        "https://raw.githubusercontent.com/OpenNeuroDatasets/ds004712/2.0.1/" + rel
    )
    volume = "https://s3.amazonaws.com/openneuro.org/ds004712/" + rel
    pointer = urlopen(reference, timeout=20).read().decode()
    digest = re.search(r"SHA256E-s\d+--([0-9a-f]{64})", pointer).group(1)
    source = urlopen(volume, timeout=60).read()
    if hashlib.sha256(source).hexdigest() != digest:
        raise ValueError("The image differs from the tagged release.")
    raw = gzip.decompress(source)
    shape = struct.unpack_from("<3h", raw, 42)
    assert (
        struct.unpack_from("<i", raw)[0] == 348
        and struct.unpack_from("<h", raw, 254)[0] > 0
    )
    kind = {2: "u1", 4: "<i2", 8: "<i4", 16: "<f4", 512: "<u2"}[
        struct.unpack_from("<h", raw, 70)[0]
    ]
    offset = int(struct.unpack_from("<f", raw, 108)[0])
    data = np.frombuffer(
        raw, dtype=kind, count=int(np.prod(shape)), offset=offset
    ).reshape(shape, order="F")
    affine = np.eye(4)
    affine[:3] = np.array(struct.unpack_from("<12f", raw, 280)).reshape(3, 4)
    corners = np.array(
        [
            [i, j, k, 1]
            for i in [0, shape[0] - 1]
            for j in [0, shape[1] - 1]
            for k in [0, shape[2] - 1]
        ]
    )
    world = (affine @ corners.T)[:3]
    pitch = 1.5
    output_shape = np.ceil(np.ptp(world, axis=1) / pitch).astype(int) + 1
    ras = np.eye(4)
    ras[:3, :3] *= pitch
    ras[:3, 3] = world.min(axis=1)
    transform = np.linalg.solve(affine, ras)
    voxels = affine_transform(
        data,
        transform[:3, :3],
        offset=transform[:3, 3],
        output_shape=tuple(output_shape),
        order=1,
        output=np.float32,
    )
    high = np.percentile(voxels[voxels > 0], 99.4)
    voxels = np.uint8(np.clip(voxels / high, 0, 1) * 255)
    target = ROOT / stem
    target.write_bytes(
        gzip.compress(voxels.tobytes(order="F"), compresslevel=7, mtime=0)
    )
    meta = {
        "subject": subject,
        "source": volume,
        "tag": "2.0.1",
        "source_sha256": digest,
        "native_dimensions": shape,
        "dimensions": output_shape.tolist(),
        "spacing_mm": pitch,
        "orientation": "RAS",
        "file": target.name,
    }
    (ROOT / manifest_name).write_text(json.dumps(meta, indent=2) + "\n")
    print(meta["dimensions"], shape, target.stat().st_size)


if __name__ == "__main__":
    build("sub-03286", "t1-ras.raw.gz", "volume.json")
    build("sub-10975", "t1-10975.raw.gz", "volume-10975.json")
