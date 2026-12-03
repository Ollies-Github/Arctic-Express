/* Orthographic view of two time series. The front edge follows observations,
   the back follows predictions. Samples between them are linear interpolations. */
const inks = [
  [14, 14, 35], [33, 39, 104], [45, 80, 227], [78, 159, 255],
  [111, 124, 222], [153, 77, 119], [239, 97, 60], [255, 169, 82], [255, 230, 160],
];

export function renderTide(width, height, samples, angle = 0) {
  const pixels = new Uint8ClampedArray(width * height * 4);
  const xTilt = .23 + angle * .12;
  const last = samples.length - 1;
  const spread = Math.min(.77, 1 - xTilt);
  let noise = 7743;
  function grain() {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    return (noise / 4294967296 - .5);
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x / width, py = y / height;
      const light = Math.max(0, 1 - 2.4 * ((px - .55) ** 2 + (py - .47) ** 2));
      const texture = grain() * 6;
      const offset = (y * width + x) * 4;
      pixels[offset] = 15 + light * 5 + texture;
      pixels[offset + 1] = 16 + light * 5 + texture;
      pixels[offset + 2] = 25 + light * 13 + texture;
      pixels[offset + 3] = 255;
    }
  }
  const low = Math.min(...samples.flat());
  const high = Math.max(...samples.flat());
  const elevation = .48 / (high - low || 1);
  // Paint strips from the far edge to the near edge, with paper-like ruled lines.
  const steps = 150;
  const previous = new Float32Array(width).fill(NaN);
  for (let strip = 0; strip <= steps; strip++) {
    const s = strip / steps;
    const start = .5 - spread / 2 + (.5 - s) * xTilt;
    for (let x = 0; x < width; x++) {
      const t = (x / width - start) / spread;
      if (t < 0 || t > 1) { previous[x] = NaN; continue; }
      const position = t * last;
      const i = Math.min(last - 1, Math.floor(position));
      const f = position - i;
      const front = samples[i][0] * (1 - f) + samples[i + 1][0] * f;
      const back = samples[i][1] * (1 - f) + samples[i + 1][1] * f;
      const level = back + s * (front - back);
      const y = (.62 + .29 * s - .10 * t - (level - low) * elevation) * height;
      const old = previous[x];
      previous[x] = y;
      const yMin = Math.max(0, Math.floor(Number.isFinite(old) ? Math.min(old, y) : y));
      const yMax = Math.min(height - 1, Math.ceil(Number.isFinite(old) ? Math.max(old, y) : y));
      const slope = ((samples[i + 1][0] - samples[i][0]) * s +
        (samples[i + 1][1] - samples[i][1]) * (1 - s)) * last * elevation;
      const weave = Math.cos(2 * Math.PI * (t * .86 + s * .59 - .68));
      const shade = Math.min(1, Math.max(0, .45 + .40 * weave - .19 * Math.tanh(slope) + .09 * s));
      const color = shade * (inks.length - 1);
      const band = Math.min(inks.length - 2, Math.floor(color));
      const blend = color - band;
      const ruling = strip % 5 === 0;
      const border = strip === 0 || strip === steps;
      for (let py = yMin; py <= yMax; py++) {
        const offset = (py * width + x) * 4;
        const line = py === Math.round(y) && (ruling || border);
        const texture = grain() * 17;
        for (let c = 0; c < 3; c++) {
          const ink = inks[band][c] * (1 - blend) + inks[band + 1][c] * blend;
          pixels[offset + c] = line ? ink * .87 + (border ? 42 : 21) + texture : ink + texture;
        }
      }
    }
  }
  return pixels;
}
