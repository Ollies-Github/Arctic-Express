"use client";
import {useEffect, useRef, useState} from "react";
import {cpuRenderer, gpuRenderer, type Draw} from "../lib/volume-render";

type Mode = "Layers" | "Volume" | "Axial";
type Pose = {yaw: number; pitch: number};
const startPose: Pose = {yaw: -1.02, pitch: .41};
const dims = [40, 64, 64];
const framePixels = 40 * 64 * 64;
const spacing = [140 / 240, 1, 1];
const sheets = new Map<number, Promise<HTMLImageElement>>();

function loadSheet(group: number) {
  const cached = sheets.get(group);
  if (cached) return cached;
  const image = new Image();
  image.src = "/voxels/run01-" + String(group).padStart(2, "0") + ".png";
  const request = image.decode().then(() => {
    if (image.naturalWidth !== 512 || image.naturalHeight !== 3520) throw Error("Unexpected preview dimensions.");
    return image;
  }).catch((error: unknown) => { if (sheets.get(group) === request) sheets.delete(group); throw error; });
  sheets.set(group, request);
  if (sheets.size > 2) sheets.delete(sheets.keys().next().value!);
  return request;
}
function frameBytes(image: HTMLImageElement, index: number) {
  const canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 320;
  const ctx = canvas.getContext("2d", {willReadFrequently: true});
  if (!ctx) throw Error("Image decoding is unavailable.");
  ctx.drawImage(image, 0, (index % 11) * 320, 512, 320, 0, 0, 512, 320);
  const rgba = ctx.getImageData(0, 0, 512, 320).data;
  const data = new Uint8Array(framePixels);
  for (let i = 0; i < framePixels; i++) data[i] = rgba[i * 4];
  return data;
}

export function VolumeInspector({index, id, stimulus, start}: {index: number; id: string; stimulus: string; start: string}) {
  const [mode, setMode] = useState<Mode>("Volume");
  const [pose, setPose] = useState<Pose>(startPose);
  const [loaded, setLoaded] = useState(-1);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [measured, setMeasured] = useState({w: 400, h: 265});
  const container = useRef<HTMLDivElement>(null);
  const view = useRef<{canvas: HTMLCanvasElement; draw: Draw; data: Uint8Array; gpu: boolean} | null>(null);
  const drag = useRef<{x: number; y: number; pose: Pose} | null>(null);
  const flat = mode === "Axial";

  useEffect(() => {
    const target = container.current;
    if (!target || flat) return;
    let active = true;
    const observer = new ResizeObserver(([entry]) => {
      const {width: w, height: h} = entry.contentRect;
      if (w && h) setMeasured({w, h});
    });
    observer.observe(target);
    const data = new Uint8Array(framePixels);
    let canvas = document.createElement("canvas");
    let draw: Draw | null = null;
    try { draw = gpuRenderer(canvas, data, dims); } catch { /* Use the software renderer on a fresh canvas. */ }
    const gpu = !!draw;
    if (!draw) { canvas = document.createElement("canvas"); draw = cpuRenderer(canvas, data, dims); }
    target.appendChild(canvas);
    view.current = {canvas, draw, data, gpu};
    const lost = () => { if (active) setFailed(true); };
    canvas.addEventListener("webglcontextlost", lost);
    return () => {
      active = false; observer.disconnect();
      canvas.removeEventListener("webglcontextlost", lost);
      draw?.dispose?.(); canvas.remove(); view.current = null;
    };
  }, [flat, attempt]);

  useEffect(() => {
    if (flat) return;
    let current = true;
    setLoaded(-1); setFailed(false);
    loadSheet(Math.floor(index / 11)).then(image => {
      const v = view.current;
      if (!current || !v) return;
      const bytes = frameBytes(image, index);
      v.data.set(bytes); v.draw.update?.(bytes); setLoaded(index);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [flat, index, attempt]);

  useEffect(() => {
    const v = view.current;
    if (!v || flat || loaded !== index || failed) return;
    const frame = requestAnimationFrame(() => {
      const scale = Math.min(v.gpu ? 1.5 : .55, (v.gpu ? 750 : 240) / measured.w);
      const w = Math.max(1, Math.round(measured.w * scale)), h = Math.max(1, Math.round(measured.h * scale));
      if (v.canvas.width !== w || v.canvas.height !== h) { v.canvas.width = w; v.canvas.height = h; }
      const cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch), cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw);
      v.draw({w, h, eye: [cp*cy, cp*sy, sp], right: [-sy, cy, 0], up: [-sp*cy, -sp*sy, cp],
        extent: spacing, zoom: mode === "Layers" ? .86 : 1.08, cut: .5, axis: 2, clipped: false, stack: mode === "Layers"});
    });
    return () => cancelAnimationFrame(frame);
  }, [flat, loaded, index, failed, pose, measured, mode]);

  function rotate(dx: number, dy: number, base = pose) {
    setPose({yaw: base.yaw + dx, pitch: Math.max(-1.35, Math.min(1.35, base.pitch + dy))});
  }
  const status = flat ? "Central axial slice" : failed ? "3D preview unavailable" : loaded !== index ? "Loading measured voxels…" : mode === "Layers" ? "Seven axial planes" : "Signal intensity";
  return <div className="volumeModule">
    <div className="volumeToolbar"><div className="modeTabs" role="group" aria-label="Preview mode">
      {(["Volume","Layers","Axial"] as const).map(item => <button key={item} type="button" aria-pressed={mode===item} onClick={() => setMode(item)}>{item}</button>)}
    </div><span className="voxelDims">40 × 64 × 64</span></div>
    <div className="volumeStage" data-mode={mode}>
      {!flat && loaded!==index && !failed && (index===19&&mode==="Volume"
        ? <img className="volumePoster" src="/voxels/vol-020-poster.png" alt=""/>
        : <div className="axialSlice pendingSlice" aria-hidden="true" style={{backgroundPosition:(index%11)*10+"% "+Math.floor(index/11)*10+"%"}}/>)}
      {flat ? <div className="axialSlice" role="img" aria-label={"Central axial slice of " + id}
        style={{backgroundPosition: (index%11)*10+"% "+Math.floor(index/11)*10+"%"}}/> :
        <div className="volumeCanvas" ref={container} tabIndex={0} role="group" aria-label={"Rotate 3D preview of "+id+" using the arrow keys"}
          onKeyDown={e => {
            const delta: Record<string,[number,number]> = {ArrowLeft:[-.2,0],ArrowRight:[.2,0],ArrowUp:[0,.12],ArrowDown:[0,-.12]};
            if (delta[e.key]) { e.preventDefault(); rotate(...delta[e.key]); }
            if (e.key==="Home") { e.preventDefault(); setPose(startPose); }
          }}
          onPointerDown={e => { if (e.button!==0) return; drag.current={x:e.clientX,y:e.clientY,pose}; e.currentTarget.setPointerCapture(e.pointerId); }}
          onPointerMove={e => {const d=drag.current; if(d) rotate((d.x-e.clientX)*.009,(e.clientY-d.y)*.007,d.pose);}}
          onPointerUp={()=>{drag.current=null;}} onPointerCancel={()=>{drag.current=null;}} onLostPointerCapture={()=>{drag.current=null;}}/>}
      <span className="stageLegend">{id.toUpperCase()}</span>
      {!flat&&!failed&&loaded===index&&<button type="button" className="resetPose" onClick={()=>setPose(startPose)} aria-label="Reset camera">Reset view</button>}
      {failed&&!flat&&<button className="retryVolume" type="button" onClick={()=>setAttempt(a=>a+1)}>Retry 3D preview</button>}
      <span className="stageStatus" role="status">{status}{!flat&&!failed&&loaded===index&&<span className="rotateHint"> · Drag to rotate</span>}</span>
    </div>
    <div className="volumeMeta"><div><small>Window start</small><strong>{start} s</strong></div><div><small>Stimulus</small><strong>{stimulus}</strong></div>
      <a className="scanCredit" href="https://raw.githubusercontent.com/OpenNeuroDatasets/ds000105/3.0.0/dataset_description.json" target="_blank" rel="noreferrer">Haxby et al. · CC0</a></div>
  </div>;
}
