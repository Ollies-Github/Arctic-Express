export type Camera = {
  w: number; h: number; eye: number[]; right: number[]; up: number[]; extent: number[];
  zoom: number; cut: number; axis: number; clipped: boolean; stack: boolean;
};
export type Draw = ((camera: Camera) => void) & {
  update?: (data: Uint8Array) => void;
  dispose?: () => void;
};
export function gpuRenderer(canvas: HTMLCanvasElement, bytes: Uint8Array, dims: number[]): Draw | null;
export function cpuRenderer(canvas: HTMLCanvasElement, bytes: Uint8Array, dims: number[]): Draw;
