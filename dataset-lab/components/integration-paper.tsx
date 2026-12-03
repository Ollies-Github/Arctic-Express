"use client";

import { useEffect, useRef } from "react";
import "./integration-paper.css";

const paperVertex = `
  attribute vec2 aPosition;
  varying vec2 vPosition;
  void main() {
    vPosition = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const paperFragment = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
  precision highp float;
#else
  precision mediump float;
#endif
  varying vec2 vPosition;
  uniform float uDpr;

  float hash(vec2 p) {
    vec3 n = fract(vec3(p.xyx) * 0.1031);
    n += dot(n, n.yzx + 33.33);
    return fract((n.x + n.y) * n.z);
  }

  float cloud(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = fract(p);
    vec2 blend = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(cell), hash(cell + vec2(1.0, 0.0)), blend.x),
      mix(hash(cell + vec2(0.0, 1.0)), hash(cell + 1.0), blend.x), blend.y);
  }

  void main() {
    vec2 px = gl_FragCoord.xy / uDpr;
    vec2 uv = vPosition;
    vec3 ivory = vec3(0.972, 0.960, 0.917);
    vec3 clay = vec3(0.912, 0.807, 0.701);
    vec3 sage = vec3(0.773, 0.831, 0.758);
    float warmth = 1.0 - smoothstep(0.0, 0.58, length((uv - vec2(0.13, 0.0)) * vec2(1.15, 1.4)));
    float coolness = 1.0 - smoothstep(0.02, 0.78, length((uv - vec2(0.92, 0.13)) * vec2(1.15, 1.5)));
    vec3 paper = mix(mix(ivory, clay, warmth * 0.50), sage, coolness * 0.62);

    float mottle = (cloud(px * 0.025) - 0.5) * 0.029;
    float fibre = (hash(floor(vec2(px.x * 0.75 + px.y * 0.23, px.y * 2.3))) - 0.5) * 0.037;
    float speckle = (hash(floor(px + vec2(19.0, 7.0))) - 0.5) * 0.075;
    vec2 dots = (px + vec2(px.y * 0.26, 0.0)) / 3.3;
    float dotWeight = 1.0 - smoothstep(0.10, 0.27, length(fract(dots) - 0.5));
    float stamp = dotWeight * mix(0.08, 0.96, hash(floor(dots))) * (warmth + coolness) * 0.048;
    gl_FragColor = vec4(paper + mottle + fibre + speckle - stamp, 1.0);
  }
`;

const wireVertex = `
  attribute vec3 aVertex;
  uniform vec2 uCentre;
  uniform vec2 uSpan;
  varying float vHeight;

  void main() {
    vec2 projected = vec2(
      aVertex.x + aVertex.y * 0.24,
      aVertex.y * 0.63 + aVertex.z * 0.89 + aVertex.x * 0.11
    );
    gl_Position = vec4(uCentre + projected * uSpan, 0.0, 1.0);
    vHeight = aVertex.z;
  }
`;

const wireFragment = `
  precision mediump float;
  uniform vec4 uInk;
  varying float vHeight;

  void main() {
    float depth = mix(0.66, 1.0, smoothstep(-0.15, 0.25, vHeight));
    gl_FragColor = vec4(uInk.rgb, uInk.a * depth);
  }
`;

function program(
  gl: WebGLRenderingContext,
  vertexSource: string,
  fragmentSource: string,
) {
  const built = gl.createProgram();
  if (!built) return null;
  const shaders: WebGLShader[] = [];

  function attach(target: WebGLProgram, type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) return false;
    shaders.push(shader);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return false;
    gl.attachShader(target, shader);
    return true;
  }

  if (attach(built, gl.VERTEX_SHADER, vertexSource) &&
    attach(built, gl.FRAGMENT_SHADER, fragmentSource)) {
    gl.linkProgram(built);
  }
  for (const shader of shaders) gl.deleteShader(shader);
  if (gl.getProgramParameter(built, gl.LINK_STATUS)) return built;
  gl.deleteProgram(built);
  return null;
}

type Point = [number, number, number];

function sheetPoint(along: number, across: number, side: 1 | -1): Point {
  const x = along * 2 - 1;
  const seam = Math.sin(along * Math.PI * 2.1 - 0.4) * 0.11;
  const lift = side === 1 ? 0.34 : -0.25;
  const bend = Math.sin(Math.PI * across) * Math.sin(Math.PI * along) * lift;
  const edge = Math.sin(along * 5.2 + (side === 1 ? 1.1 : 0.3)) * across * 0.16;
  return [
    x + across * (side === 1 ? 0.09 : -0.035) * Math.sin(along * 3.4),
    side * across * (0.44 + 0.16 * Math.sin(along * Math.PI)),
    seam + bend + edge + across ** 3 * lift * 0.64,
  ];
}

function sheet(side: 1 | -1) {
  const lines: number[] = [];
  const columns = 36;
  const rows = 14;
  for (let x = 0; x <= columns; x += 1) {
    for (let y = 0; y <= rows; y += 1) {
      const current = sheetPoint(x / columns, y / rows, side);
      if (x < columns) lines.push(...current, ...sheetPoint((x + 1) / columns, y / rows, side));
      if (y < rows) lines.push(...current, ...sheetPoint(x / columns, (y + 1) / rows, side));
    }
  }
  return new Float32Array(lines);
}

function createRenderer(canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: false,
    depth: false,
    powerPreference: "low-power",
  });
  if (!gl) return null;

  const paper = program(gl, paperVertex, paperFragment);
  const wire = program(gl, wireVertex, wireFragment);
  const quadBuffer = gl.createBuffer();
  const sheetBuffer = gl.createBuffer();
  const dispose = () => {
    gl.deleteBuffer(quadBuffer);
    gl.deleteBuffer(sheetBuffer);
    gl.deleteProgram(paper);
    gl.deleteProgram(wire);
  };
  if (!paper || !wire || !quadBuffer || !sheetBuffer) {
    dispose();
    return null;
  }

  gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const cool = sheet(-1);
  const warm = sheet(1);
  const both = new Float32Array(cool.length + warm.length);
  both.set(cool);
  both.set(warm, cool.length);
  gl.bindBuffer(gl.ARRAY_BUFFER, sheetBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, both, gl.STATIC_DRAW);

  const paperPosition = gl.getAttribLocation(paper, "aPosition");
  const pixelScale = gl.getUniformLocation(paper, "uDpr");
  const wirePosition = gl.getAttribLocation(wire, "aVertex");
  const centre = gl.getUniformLocation(wire, "uCentre");
  const span = gl.getUniformLocation(wire, "uSpan");
  const ink = gl.getUniformLocation(wire, "uInk");

  return {
    dispose,
    draw(width: number, height: number) {
      const scale = Math.min(window.devicePixelRatio || 1, 1.5, 2048 / width, 1024 / height);
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.useProgram(paper);
      gl.bindBuffer(gl.ARRAY_BUFFER, quadBuffer);
      gl.enableVertexAttribArray(paperPosition);
      gl.vertexAttribPointer(paperPosition, 2, gl.FLOAT, false, 0, 0);
      gl.uniform1f(pixelScale, scale);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(paperPosition);

      const narrow = width < 720;
      const meshWidth = Math.min(570, width * (narrow ? 0.81 : 0.48));
      const meshHeight = Math.min(229, height * 0.45);
      gl.useProgram(wire);
      gl.bindBuffer(gl.ARRAY_BUFFER, sheetBuffer);
      gl.enableVertexAttribArray(wirePosition);
      gl.vertexAttribPointer(wirePosition, 3, gl.FLOAT, false, 0, 0);
      gl.uniform2f(centre, narrow ? -0.05 : -0.45, narrow ? -0.20 : -0.69);
      gl.uniform2f(span, meshWidth / width, meshHeight / height);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform4f(ink, 0.19, 0.32, 0.26, narrow ? 0.15 : 0.25);
      gl.drawArrays(gl.LINES, 0, cool.length / 3);
      gl.uniform4f(ink, 0.41, 0.31, 0.20, narrow ? 0.17 : 0.30);
      gl.drawArrays(gl.LINES, cool.length / 3, warm.length / 3);
      gl.disableVertexAttribArray(wirePosition);
    },
  };
}

export function IntegrationPaper() {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    let renderer = createRenderer(canvas);
    let frame = 0;

    function draw() {
      if (!canvas || !renderer) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (width > 0 && height > 0) {
        renderer.draw(width, height);
        canvas.dataset.ready = "true";
      }
    }

    function requestDraw() {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    }

    function contextLost(event: Event) {
      event.preventDefault();
      renderer = null;
      if (canvas) delete canvas.dataset.ready;
    }

    function contextRestored() {
      if (!canvas) return;
      renderer = createRenderer(canvas);
      requestDraw();
    }

    const observer = new ResizeObserver(requestDraw);
    observer.observe(canvas);
    canvas.addEventListener("webglcontextlost", contextLost);
    canvas.addEventListener("webglcontextrestored", contextRestored);
    requestDraw();

    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer.disconnect();
      canvas.removeEventListener("webglcontextlost", contextLost);
      canvas.removeEventListener("webglcontextrestored", contextRestored);
      renderer?.dispose();
      delete canvas.dataset.ready;
    };
  }, []);

  return (
    <div className="integrationPaper" aria-hidden="true">
      <canvas ref={ref} />
    </div>
  );
}
