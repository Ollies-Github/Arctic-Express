import { gpuRenderer, cpuRenderer } from "./volume-render.js";

const el = (id) => document.getElementById(id);
const planes = ["Sagittal", "Coronal", "Axial"],
  coordNames = ["R", "A", "S"];
const horizontal = [1, 0, 0],
  vertical = [2, 2, 1];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const state = {
  axis: 0,
  clipped: true,
  yaw: 0.61,
  pitch: 0.2,
  zoom: 1.17,
  fractions: [0.52, 0.5, 0.53],
};
const scanFiles = {
  "sub-03286": "volume.json",
  "sub-10975": "volume-10975.json",
};
async function loadScan(subject) {
  const meta = await (await fetch(scanFiles[subject])).json();
  const resp = await fetch(meta.file);
  if (!resp.ok) throw Error("Volume file unavailable");
  const bytes = new Uint8Array(
    await new Response(
      resp.body.pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer(),
  );
  if (bytes.length !== meta.dimensions.reduce((a, b) => a * b, 1))
    throw Error("Incomplete scan");
  return { meta, bytes };
}

async function setup() {
  let { meta, bytes } = await loadScan("sub-03286");
  let dims = meta.dimensions,
    extent = dims.map((n) => n / Math.max(...dims));
  let canvas = el("volume-canvas"),
    draw;
  try {
    draw = gpuRenderer(canvas, bytes, dims);
  } catch {
    const replacement = canvas.cloneNode(false);
    canvas.replaceWith(replacement);
    canvas = replacement;
  }
  const hardware = Boolean(draw);
  draw ??= cpuRenderer(canvas, bytes, dims);
  canvas.dataset.renderer = hardware ? "webgl2" : "cpu";
  const volumes = new Map([[meta.subject, { meta, bytes, draw }]]);
  const sliceViews = planes.map((name, i) => {
    const button = document.createElement("button");
    button.className = "sliceview";
    button.type = "button";
    button.setAttribute(
      "aria-label",
      "Inspect " + name.toLowerCase() + " section",
    );
    const section = document.createElement("canvas"),
      tag = document.createElement("span"),
      number = document.createElement("span");
    tag.className = "cutname";
    tag.textContent = name;
    number.className = "cutnum";
    button.append(section, tag, number);
    document.querySelector(".slicegrid").append(button);
    button.onclick = (event) => {
      if (event.detail) {
        const rect = button.getBoundingClientRect(),
          box = sliceBounds(i, rect.width, rect.height);
        const fx = (event.clientX - rect.left - box.left) / box.width,
          fy = 1 - (event.clientY - rect.top - box.top) / box.height;
        if (fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1) {
          state.fractions[horizontal[i]] = fx;
          state.fractions[vertical[i]] = fy;
        }
      }
      setAxis(i);
    };
    return {
      button,
      section,
      number,
      layer: document.createElement("canvas"),
      last: -1,
    };
  });
  function sliceBounds(axis, width, height) {
    const a = horizontal[axis],
      b = vertical[axis],
      scale = Math.min(width / dims[a], height / dims[b]);
    const w = dims[a] * scale,
      h = dims[b] * scale;
    return {
      left: (width - w) / 2,
      top: (height - h) / 2,
      width: w,
      height: h,
    };
  }
  function renderSections() {
    sliceViews.forEach(({ button, section, number, layer }, i) => {
      const a = horizontal[i],
        b = vertical[i],
        index = Math.round(state.fractions[i] * (dims[i] - 1));
      button.dataset.active = String(i === state.axis);
      button.setAttribute("aria-pressed", String(i === state.axis));
      number.textContent = index + 1;
      if (sliceViews[i].last !== index) {
        layer.width = dims[a];
        layer.height = dims[b];
        const layerCtx = layer.getContext("2d");
        const im = layerCtx.createImageData(layer.width, layer.height);
        const pt = [0, 0, 0];
        pt[i] = index;
        for (let y = 0; y < layer.height; y++) {
          pt[b] = layer.height - 1 - y;
          for (let x = 0; x < layer.width; x++) {
            pt[a] = x;
            const val = bytes[pt[0] + dims[0] * (pt[1] + dims[1] * pt[2])],
              p = 4 * (x + y * layer.width);
            im.data[p] = val;
            im.data[p + 1] = val;
            im.data[p + 2] = val;
            im.data[p + 3] = 255;
          }
        }
        layerCtx.putImageData(im, 0, 0);
        sliceViews[i].last = index;
      }
      const w = Math.max(1, Math.round(button.clientWidth * 1.5)),
        h = Math.max(1, Math.round(button.clientHeight * 1.5));
      if (section.width !== w || section.height !== h) {
        section.width = w;
        section.height = h;
      }
      const cx = section.getContext("2d");
      cx.fillStyle = "#091318";
      cx.fillRect(0, 0, w, h);
      const box = sliceBounds(i, w, h);
      cx.drawImage(layer, box.left, box.top, box.width, box.height);
      const x = box.left + state.fractions[a] * box.width,
        y = box.top + (1 - state.fractions[b]) * box.height;
      cx.strokeStyle = i === state.axis ? "#ffd2a7ad" : "#9de9d794";
      cx.lineWidth = 1;
      cx.beginPath();
      cx.moveTo(box.left, y);
      cx.lineTo(box.left + box.width, y);
      cx.moveTo(x, box.top);
      cx.lineTo(x, box.top + box.height);
      cx.stroke();
    });
    const a = state.axis,
      max = dims[a] - 1,
      value = Math.round(state.fractions[a] * max);
    el("depth").max = max;
    el("depth").value = value;
    el("depth-value").value = value + 1 + " / " + dims[a];
  }
  function setAxis(n) {
    state.axis = n;
    state.clipped = true;
    // Face the exposed half of the section when changing its orientation.
    if (n === 0) {
      state.yaw = 0.61;
      state.pitch = 0.2;
    } else if (n === 1) {
      state.yaw = 1.19;
      state.pitch = 0.24;
    } else {
      state.yaw = 0.8;
      state.pitch = 0.95;
    }
    sync();
    requestDraw();
  }
  function sync() {
    document
      .querySelectorAll("[data-mode]")
      .forEach((b) =>
        b.setAttribute(
          "aria-pressed",
          b.dataset.mode ===
            (state.stack ? "stack" : state.clipped ? "cut" : "full"),
        ),
      );
    document
      .querySelectorAll("[data-axis]")
      .forEach((b) =>
        b.setAttribute("aria-pressed", Number(b.dataset.axis) === state.axis),
      );
    renderSections();
  }
  function triad(right, up) {
    const cx = el("axes").getContext("2d");
    cx.clearRect(0, 0, 100, 100);
    cx.font = "bold 17px monospace";
    cx.textAlign = "center";
    cx.textBaseline = "middle";
    [0, 1, 2].forEach((_, i) => {
      const x = 48 + right[i] * 28,
        y = 52 - up[i] * 28;
      cx.strokeStyle = cx.fillStyle = ["#ffb99b", "#9ce3d6", "#c0c6ff"][i];
      cx.lineWidth = 2;
      cx.beginPath();
      cx.moveTo(48, 52);
      cx.lineTo(x, y);
      cx.stroke();
      cx.fillText(coordNames[i], 48 + right[i] * 41, 52 - up[i] * 41);
    });
  }
  let frame = 0;
  function requestDraw() {
    if (!frame) frame = requestAnimationFrame(render);
  }
  function render() {
    frame = 0;
    const scale = hardware
      ? Math.min(
          window.devicePixelRatio || 1,
          1.35,
          1250 / Math.max(1, canvas.clientWidth),
        )
      : Math.min(1, 420 / Math.max(1, canvas.clientWidth));
    const w = Math.max(1, Math.round(canvas.clientWidth * scale)),
      h = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const cy = Math.cos(state.yaw),
      sy = Math.sin(state.yaw),
      cp = Math.cos(state.pitch),
      sp = Math.sin(state.pitch);
    const eye = [cp * cy, cp * sy, sp],
      right = [-sy, cy, 0],
      up = [-sp * cy, -sp * sy, cp];
    draw({
      w,
      h,
      eye,
      right,
      up,
      extent,
      zoom: state.stack ? state.zoom * 0.75 : state.zoom,
      axis: state.axis,
      cut: state.fractions[state.axis],
      clipped: state.clipped,
      stack: !!state.stack,
    });
    triad(right, up);
    canvas.dataset.frame = String(Number(canvas.dataset.frame || 0) + 1);
  }
  function rotate(dx, dy) {
    state.yaw -= dx * 0.009;
    state.pitch = clamp(state.pitch + dy * 0.009, -1.47, 1.47);
    requestDraw();
  }
  function zoom(factor) {
    state.zoom = clamp(state.zoom * factor, 0.65, 2.4);
    requestDraw();
  }
  let drag = null;
  canvas.onpointerdown = (e) => {
    if (drag) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    rotate(e.clientX - drag.x, e.clientY - drag.y);
    drag.x = e.clientX;
    drag.y = e.clientY;
  };
  canvas.onlostpointercapture = () => (drag = null);
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(-clamp(e.deltaY, -150, 150) * 0.002));
  };
  canvas.onkeydown = (e) => {
    const delta = {
      ArrowLeft: [-10, 0],
      ArrowRight: [10, 0],
      ArrowUp: [0, -10],
      ArrowDown: [0, 10],
    }[e.key];
    if (delta) {
      rotate(...delta);
      e.preventDefault();
    } else if (["+", "=", "-"].includes(e.key)) {
      zoom(e.key === "-" ? 0.9 : 1.1);
      e.preventDefault();
    }
  };
  document
    .querySelectorAll("[data-axis]")
    .forEach((b) => (b.onclick = () => setAxis(Number(b.dataset.axis))));
  document.querySelectorAll("[data-mode]").forEach(
    (b) =>
      (b.onclick = () => {
        state.stack = b.dataset.mode === "stack";
        state.clipped = b.dataset.mode === "cut";
        if (state.stack) {
          state.yaw = 0.88;
          state.pitch = 0.32;
        }
        sync();
        requestDraw();
      }),
  );
  el("depth").oninput = () => {
    state.fractions[state.axis] =
      Number(el("depth").value) / (dims[state.axis] - 1);
    state.clipped = true;
    sync();
    requestDraw();
  };
  el("reset-camera").onclick = () => {
    Object.assign(state, {
      axis: 0,
      stack: false,
      clipped: true,
      yaw: 0.61,
      pitch: 0.2,
      zoom: 1.17,
      fractions: [0.52, 0.5, 0.53],
    });
    sync();
    requestDraw();
  };
  el("enlarge").onclick = () => zoom(1.15);
  el("shrink").onclick = () => zoom(1 / 1.15);
  const surface = document.querySelector(".instrument");
  el("expand").onclick = async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (surface.requestFullscreen) {
      try {
        await surface.requestFullscreen();
        return;
      } catch {}
    }
    surface.classList.toggle("expanded");
    el("expand").setAttribute(
      "aria-label",
      surface.classList.contains("expanded")
        ? "Close expanded viewer"
        : "Expand viewer",
    );
  };
  document.addEventListener("fullscreenchange", () =>
    el("expand").setAttribute(
      "aria-label",
      document.fullscreenElement ? "Close expanded viewer" : "Expand viewer",
    ),
  );
  el("scanselect").onchange = async () => {
    const subject = el("scanselect").value;
    el("scanselect").disabled = true;
    el("volstatus").textContent = "Loading " + subject + "…";
    try {
      let cached = volumes.get(subject);
      if (!cached) {
        const scan = await loadScan(subject);
        cached = {
          ...scan,
          draw: hardware
            ? gpuRenderer(canvas, scan.bytes, scan.meta.dimensions)
            : cpuRenderer(canvas, scan.bytes, scan.meta.dimensions),
        };
        volumes.set(subject, cached);
      }
      ({ meta, bytes, draw } = cached);
      dims = meta.dimensions;
      extent = dims.map((n) => n / Math.max(...dims));
      sliceViews.forEach((v) => (v.last = -1));
      sync();
      requestDraw();
      canvas.dataset.subject = subject;
      el("volstatus").textContent = "";
    } catch {
      el("scanselect").value = meta.subject;
      el("volstatus").textContent =
        "This specimen could not load. The previous scan is still displayed.";
    } finally {
      el("scanselect").disabled = false;
    }
  };
  canvas.dataset.subject = meta.subject;
  const resize = new ResizeObserver(() => {
    renderSections();
    requestDraw();
  });
  resize.observe(canvas.parentElement);
  resize.observe(document.querySelector(".slicegrid"));
  sync();
  requestDraw();
  el("volstatus").textContent = "";
}
setup().catch(() => {
  el("volstatus").textContent =
    "The 3D scan could not load. Reload the page to retry.";
});
