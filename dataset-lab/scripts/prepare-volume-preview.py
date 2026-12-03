"""Pack the 121 source volumes into eleven lossless PNG sheets for the viewer.

Input is sub-1, run 01 of OpenNeuro ds000105, snapshot 3.0.0. Source intensity
is windowed to eight bits for display. X is flipped into RAS display order.
Requires NumPy and Pillow. No source pixels leave this machine during conversion.
"""
import argparse
import gzip
import hashlib
import struct
from pathlib import Path

import numpy as np
from PIL import Image


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("nifti", type=Path)
    parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "public" / "voxels")
    args = parser.parse_args()
    source = args.nifti.read_bytes()
    if hashlib.md5(source).hexdigest() != "7e1f97ca1367d33f06e12170feeabe4a":
        raise ValueError("This worker expects the publisher's tagged run-01 Git-annex object.")
    raw = gzip.decompress(source)
    shape = struct.unpack_from("<8h", raw, 40)
    offset = int(struct.unpack_from("<f", raw, 108)[0])
    if shape[1:5] != (40, 64, 64, 121) or struct.unpack_from("<h", raw, 70)[0] != 4:
        raise ValueError("Unexpected NIfTI layout.")
    volumes = np.frombuffer(raw, dtype="<i2", count=121 * 64 * 64 * 40, offset=offset).reshape(121, 64, 64, 40)
    args.out.mkdir(parents=True, exist_ok=True)
    for group in range(11):
        block = volumes[group * 11:(group + 1) * 11, :, :, ::-1]
        pixels = np.clip((block.astype(np.float32) - 200) * (255.0 / 1900), 0, 255).astype(np.uint8)
        Image.fromarray(pixels.reshape(11 * 320, 512)).save(args.out / f"run01-{group:02d}.png", optimize=True)


if __name__ == "__main__":
    main()
