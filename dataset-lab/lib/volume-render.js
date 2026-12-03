// Orthographic volume ray casting. World axes follow the RAS display grid.
const vertex = `#version 300 es
void main(){
 vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);
 gl_Position=vec4(p*2.-1.,0.,1.);
}`;
const fragment = `#version 300 es
precision highp float;
precision highp sampler3D;
uniform sampler3D scan;
uniform vec3 extent, eye, rightDir, upDir, dims;
uniform vec2 viewport;
uniform float zoom, cut;
uniform int axis, clipped;
out vec4 outColor;
void main(){
 vec2 uv=(gl_FragCoord.xy/viewport*2.-1.)*vec2(viewport.x/viewport.y,1.);
 vec3 from=eye*2.7+(rightDir*uv.x+upDir*uv.y)*.57/zoom;
 vec3 dir=-eye;
 vec3 hi=extent*.5,lo=-hi;
 if(clipped==1)hi[axis]=extent[axis]*(cut-.5);
 vec3 inv=1./(dir+vec3(0.0000001));
 vec3 a=(lo-from)*inv,b=(hi-from)*inv;
 vec3 nearT=min(a,b),farT=max(a,b);
 float start=max(nearT.x,max(nearT.y,nearT.z)),end=min(farT.x,min(farT.y,farT.z));
 if(end<=start && clipped!=2){outColor=vec4(0.);return;}
 vec3 pos=(from+dir*(start+.001))/extent+.5;
 vec3 stepVec=dir*.0048/extent;vec3 color=vec3(0.);float alpha=0.;
 bool face=clipped==1 && dir[axis]<0. && abs(start-nearT[axis])<.0005;
 if(clipped==2){
  for(int j=0;j<7;j++){
   int idx=dir[axis]<0.?6-j:j;
   float f=float(idx-3);
   float t=(extent[axis]*f*.18-from[axis])/dir[axis];
   vec3 q=(from+dir*t)/extent+.5;
   q[axis]=clamp(cut+f*.08,0.,1.);
   if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.))))continue;
   float value=texture(scan,q).r;
   float edgeDistance=1.;
   for(int k=0;k<3;k++)if(k!=axis)edgeDistance=min(edgeDistance,min(q[k],1.-q[k]));
   float edge=1.-smoothstep(.001,.006,edgeDistance);
   float opacity=mix(.035,.85,smoothstep(.02,.42,value));
   opacity=max(opacity,edge*.67);
   vec3 plate=mix(vec3(.23,.45,.46),vec3(.99,.97,.89),sqrt(value));
   plate=mix(plate,idx==3?vec3(1.,.67,.46):vec3(.44,.84,.78),edge);
   color+=(1.-alpha)*opacity*plate;alpha+=(1.-alpha)*opacity;
  }
  outColor=vec4(color,alpha);return;
 }
 for(int i=0;i<320;i++){
  if(start+float(i)*.0048>end || alpha>.985)break;
  float v=texture(scan,pos).r;
  if(face && i==0 && v>.075){
   vec3 tint=mix(vec3(.24,.25,.23),vec3(1.,.925,.81),smoothstep(.10,.82,v));
   color=tint*pow(v,.35);alpha=.98;break;
  }
  if(v>.12){
   float op=smoothstep(.12,.59,v)*.38;
   vec3 delta=1./dims;
   vec3 normal=vec3(texture(scan,pos-vec3(delta.x,0,0)).r-texture(scan,pos+vec3(delta.x,0,0)).r,
                    texture(scan,pos-vec3(0,delta.y,0)).r-texture(scan,pos+vec3(0,delta.y,0)).r,
                    texture(scan,pos-vec3(0,0,delta.z)).r-texture(scan,pos+vec3(0,0,delta.z)).r);
   normal/=max(length(normal),.0001);
   vec3 light=normalize(eye+upDir*.85-rightDir*.72);
   float lum=.27+.70*max(0.,dot(normal,light))+.14*max(0.,dot(normal,eye));
   vec3 tissue=mix(vec3(.34,.55,.57),vec3(.99,.97,.88),smoothstep(.15,.80,v));
   color+=(1.-alpha)*op*tissue*lum;alpha+=(1.-alpha)*op;
  }
  pos+=stepVec;
 }
 outColor=vec4(color,alpha);
}`;

export function gpuRenderer(canvas, data, dims) {
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, src] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, src);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_3D, tex);
  for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R])
    gl.texParameteri(gl.TEXTURE_3D, key, gl.CLAMP_TO_EDGE);
  for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
    gl.texParameteri(gl.TEXTURE_3D, key, gl.LINEAR);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(
    gl.TEXTURE_3D,
    0,
    gl.R8,
    ...dims,
    0,
    gl.RED,
    gl.UNSIGNED_BYTE,
    data,
  );
  const u = Object.fromEntries(
    [
      "extent",
      "dims",
      "viewport",
      "eye",
      "rightDir",
      "upDir",
      "zoom",
      "cut",
      "axis",
      "clipped",
    ].map((k) => [k, gl.getUniformLocation(program, k)]),
  );
  gl.uniform3fv(u.dims, dims);
  const draw = (state) => {
    const { w, h, eye, right, up, extent, zoom, cut, axis, clipped } = state;
    gl.useProgram(program);
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.viewport(0, 0, w, h);
    gl.uniform2f(u.viewport, w, h);
    gl.uniform3fv(u.eye, eye);
    gl.uniform3fv(u.rightDir, right);
    gl.uniform3fv(u.upDir, up);
    gl.uniform3fv(u.extent, extent);
    gl.uniform1f(u.zoom, zoom);
    gl.uniform1f(u.cut, cut);
    gl.uniform1i(u.axis, axis);
    gl.uniform1i(u.clipped, state.stack ? 2 : clipped ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  draw.update = (pixels) => {
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texSubImage3D(gl.TEXTURE_3D, 0, 0, 0, 0, ...dims, gl.RED, gl.UNSIGNED_BYTE, pixels);
  };
  draw.dispose = () => {
    gl.deleteTexture(tex);
    gl.deleteProgram(program);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
  };
  return draw;
}

// Retain rotation and sectioning on devices without WebGL2 using a lower-resolution surface render.
export function cpuRenderer(canvas, data, dims) {
  const ctx = canvas.getContext("2d");
  const [nx, ny, nz] = dims;
  function sample(x, y, z) {
    return data[
      Math.max(0, Math.min(nx - 1, Math.round(x))) +
        nx *
          (Math.max(0, Math.min(ny - 1, Math.round(y))) +
            ny * Math.max(0, Math.min(nz - 1, Math.round(z))))
    ];
  }
  return ({
    w,
    h,
    eye,
    right,
    up,
    extent,
    zoom,
    cut,
    axis,
    clipped,
    stack,
  }) => {
    const img = ctx.createImageData(w, h),
      pixels = img.data;
    const dir = eye.map((v) => -v),
      hi = extent.map((v) => v * 0.5),
      lo = hi.map((v) => -v);
    if (clipped) hi[axis] = extent[axis] * (cut - 0.5);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const k = (y * w + x) * 4,
          ux = (((2 * x - w) / h) * 0.57) / zoom,
          uy = (((h - 2 * y) / h) * 0.57) / zoom;
        const o = eye.map((v, j) => 2.7 * v + ux * right[j] + uy * up[j]);
        if (stack) {
          let rr = 0,
            gg = 0,
            bb = 0,
            alpha = 0;
          for (let j = 0; j < 7; j++) {
            const layer = dir[axis] < 0 ? 6 - j : j,
              f = layer - 3;
            const t = (extent[axis] * f * 0.18 - o[axis]) / (dir[axis] || 1e-8);
            const q = o.map((v, n) => (v + dir[n] * t) / extent[n] + 0.5);
            q[axis] = Math.min(1, Math.max(0, cut + f * 0.08));
            if (q.some((v) => v < 0 || v > 1)) continue;
            const val = sample(...q.map((v, n) => v * (dims[n] - 1))) / 255;
            const edge = q.some(
              (v, n) => n !== axis && (v < 0.005 || v > 0.995),
            );
            const weight =
              (1 - alpha) * (edge ? 0.7 : 0.035 + Math.min(1, val * 2) * 0.82);
            rr +=
              weight *
              (edge ? (layer === 3 ? 1 : 0.44) : 0.22 + 0.77 * Math.sqrt(val));
            gg += weight * (edge ? 0.84 : 0.4 + 0.59 * Math.sqrt(val));
            bb += weight * (edge ? 0.75 : 0.43 + 0.55 * Math.sqrt(val));
            alpha += weight;
          }
          if (alpha) {
            pixels[k] = (255 * rr) / alpha;
            pixels[k + 1] = (255 * gg) / alpha;
            pixels[k + 2] = (255 * bb) / alpha;
            pixels[k + 3] = 255 * alpha;
          }
          continue;
        }
        let start = -Infinity,
          end = Infinity,
          nearAxis = -1;
        for (let j = 0; j < 3; j++) {
          const a = (lo[j] - o[j]) / (dir[j] || 1e-8),
            b = (hi[j] - o[j]) / (dir[j] || 1e-8);
          if (Math.min(a, b) > start) {
            start = Math.min(a, b);
            nearAxis = j;
          }
          end = Math.min(end, Math.max(a, b));
        }
        if (start >= end) continue;
        for (let t = start + 0.001; t < end; t += 0.008) {
          const ix = ((o[0] + dir[0] * t) / extent[0] + 0.5) * (nx - 1),
            iy = ((o[1] + dir[1] * t) / extent[1] + 0.5) * (ny - 1),
            iz = ((o[2] + dir[2] * t) / extent[2] + 0.5) * (nz - 1);
          const v = sample(ix, iy, iz);
          if (v < 47) continue;
          let light = 0.6;
          if (
            clipped &&
            nearAxis === axis &&
            dir[axis] < 0 &&
            t - start < 0.007
          )
            light = 0.86;
          else {
            const gx = sample(ix - 1, iy, iz) - sample(ix + 1, iy, iz),
              gy = sample(ix, iy - 1, iz) - sample(ix, iy + 1, iz),
              gz = sample(ix, iy, iz - 1) - sample(ix, iy, iz + 1);
            light =
              0.3 +
              0.65 *
                Math.max(
                  0,
                  (gx * eye[0] + gy * eye[1] + gz * eye[2]) /
                    Math.max(1, Math.hypot(gx, gy, gz)),
                );
          }
          const val = Math.min(255, 60 + 1.05 * v) * light;
          pixels[k] = val;
          pixels[k + 1] = val * 1.04;
          pixels[k + 2] = val * 1.01;
          pixels[k + 3] = 255;
          break;
        }
      }
    ctx.putImageData(img, 0, 0);
  };
}
