// GLSL ES 3.00 sources for the three draw programs. Three.js injected fog
// chunks and built-in uniforms (cameraPosition, modelViewMatrix, …); here they
// are explicit. Colours are passed through as sRGB bytes (the canvas textures
// and palette hexes already hold final sRGB values), so no encode/decode is
// done in-shader; the one exception is handled by the caller (see renderer).

const FOG_PARS = /* glsl */ `
  uniform float uFogEnabled;
  uniform vec3 uFogColor;
  uniform vec2 uFogRange;
`
const FOG_APPLY = /* glsl */ `
  if (uFogEnabled > 0.5) {
    float f = smoothstep(uFogRange.x, uFogRange.y, vFogDepth);
    color.rgb = mix(color.rgb, uFogColor, f);
  }
`

// Interleaved gradient noise: a cheap screen-space blue-noise pattern in [0,1).
// Used to dither the backdrop so the smooth headlight gradient does not band
// when it is quantised to 8 bits (the steps are most visible in dark tones).
const IGN = /* glsl */ `
  float ign(vec2 p) {
    return fract(52.9829189 * fract(0.06711056 * p.x + 0.00583715 * p.y));
  }
`

// Dither amplitude. The sheet blends over the clear colour at ~0.45 alpha, so
// noise added here is scaled down by the blend; ~2/255 peak-to-peak in the
// shader lands at roughly +/-0.5 of a stored level after blending, enough to
// break the banding without turning flat areas into visible grain.
const DITHER = /* glsl */ `
  outColor.rgb += (ign(gl_FragCoord.xy) - 0.5) * (2.0 / 255.0);
`

// Solid colour: box borders, link ribbons, arrowheads, handles.
export const SOLID_VS = /* glsl */ `#version 300 es
  in vec3 aPosition;
  uniform mat4 uView;
  uniform mat4 uViewProj;
  out float vFogDepth;
  void main() {
    vec4 mv = uView * vec4(aPosition, 1.0);
    vFogDepth = -mv.z;
    gl_Position = uViewProj * vec4(aPosition, 1.0);
  }
`
export const SOLID_FS = /* glsl */ `#version 300 es
  precision highp float;
  uniform vec4 uColor;
  in float vFogDepth;
  out vec4 fragColor;
  ${FOG_PARS}
  void main() {
    vec4 color = uColor;
    ${FOG_APPLY}
    fragColor = color;
  }
`

// Textured: box faces (baked face+label) and link labels (transparent ink).
export const TEXTURED_VS = /* glsl */ `#version 300 es
  in vec3 aPosition;
  in vec2 aUV;
  uniform mat4 uView;
  uniform mat4 uViewProj;
  out vec2 vUV;
  out float vFogDepth;
  void main() {
    vec4 mv = uView * vec4(aPosition, 1.0);
    vFogDepth = -mv.z;
    vUV = aUV;
    gl_Position = uViewProj * vec4(aPosition, 1.0);
  }
`
export const TEXTURED_FS = /* glsl */ `#version 300 es
  precision highp float;
  uniform sampler2D uMap;
  uniform vec4 uTint;
  in vec2 vUV;
  in float vFogDepth;
  out vec4 fragColor;
  ${FOG_PARS}
  void main() {
    vec4 color = texture(uMap, vUV) * uTint;
    ${FOG_APPLY}
    fragColor = color;
  }
`

// Backdrop: shaded quadric sheet + coordinate grid in one pass. Ported from the
// former ShaderMaterial; the fragment snaps each pixel to the exact quadric so
// the grid stays smooth at any mesh resolution.
export const SURFACE_VS = /* glsl */ `#version 300 es
  in vec3 aPosition;
  uniform mat4 uView;
  uniform mat4 uViewProj;
  out vec3 vWorldPosition;
  out float vFogDepth;
  void main() {
    vWorldPosition = aPosition;
    vec4 mv = uView * vec4(aPosition, 1.0);
    vFogDepth = -mv.z;
    gl_Position = uViewProj * vec4(aPosition, 1.0);
  }
`
export const SURFACE_FS = /* glsl */ `#version 300 es
  precision highp float;
  uniform vec3 uCameraPos;
  uniform vec3 uSurfaceColor;
  uniform vec3 uGridColor;
  uniform float uOpacity;
  uniform float uGridEnabled;
  uniform float uGridSpacing;
  uniform float uChartScale;
  uniform float uGridOpacity;
  uniform float uGridWidth;
  uniform float uCurvature;
  uniform float uAmbient;
  uniform float uLight;
  uniform float uLightDecay;
  in vec3 vWorldPosition;
  in float vFogDepth;
  out vec4 fragColor;
  ${FOG_PARS}
  ${IGN}
  void main() {
    vec3 origin = uCameraPos;
    vec3 dir = normalize(vWorldPosition - origin);
    float qa = uCurvature * (dir.x * dir.x + dir.y * dir.y) + dir.z * dir.z;
    float qb = 2.0 * (uCurvature * (origin.x * dir.x + origin.y * dir.y) + origin.z * dir.z);
    float qc = uCurvature * (origin.x * origin.x + origin.y * origin.y) + origin.z * origin.z - 1.0;
    vec3 point = vWorldPosition;
    float disc = qb * qb - 4.0 * qa * qc;
    if (disc > 0.0 && abs(qa) > 1e-6) {
      float sq = sqrt(disc);
      float t1 = (-qb - sq) / (2.0 * qa);
      float t2 = (-qb + sq) / (2.0 * qa);
      vec3 p1 = origin + t1 * dir;
      vec3 p2 = origin + t2 * dir;
      vec3 d1 = p1 - vWorldPosition;
      vec3 d2 = p2 - vWorldPosition;
      point = dot(d1, d1) < dot(d2, d2) ? p1 : p2;
    }
    vec3 normal = normalize(vec3(
      uCurvature * point.x,
      uCurvature * point.y,
      point.z
    ));
    vec3 toCamera = origin - point;
    float dist = length(toCamera);
    vec3 lightDir = toCamera / max(dist, 1e-4);
    if (dot(normal, lightDir) < 0.0) {
      normal = -normal;
    }
    float ndotl = max(dot(normal, lightDir), 0.0);
    float atten = pow(max(dist, 1e-4), -uLightDecay);
    vec3 color = uSurfaceColor * (uAmbient + uLight * ndotl * atten);
    float alpha = uOpacity;
    if (uGridEnabled > 0.5) {
      vec2 chart = vec2(-point.x, point.y) * uChartScale;
      vec2 gridCoord = chart / uGridSpacing;
      vec2 lineDist = abs(fract(gridCoord - 0.5) - 0.5) / fwidth(gridCoord);
      float grid = 1.0 - min(min(lineDist.x, lineDist.y) / uGridWidth, 1.0);
      color = mix(color, uGridColor, grid);
      alpha = mix(alpha, uGridOpacity, grid);
    }
    vec4 outColor = vec4(color, alpha);
    if (uFogEnabled > 0.5) {
      float f = smoothstep(uFogRange.x, uFogRange.y, vFogDepth);
      outColor.rgb = mix(outColor.rgb, uFogColor, f);
    }
    ${DITHER}
    fragColor = outColor;
  }
`
