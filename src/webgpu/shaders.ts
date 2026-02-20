/**
 * WebGPU Raymarching Shaders
 * Provides scaffolding for LLM-generated raymarching code
 */

export const defaultVertexShader = /* wgsl */ `
struct VertexOutput {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn main(@builtin(vertex_index) vertexIndex: u32) -> VertexOutput {
  // Full-screen triangle
  var pos = array<vec2f, 3>(
    vec2f(-1.0, -1.0),
    vec2f(3.0, -1.0),
    vec2f(-1.0, 3.0)
  );
  
  var uv = array<vec2f, 3>(
    vec2f(0.0, 0.0),
    vec2f(2.0, 0.0),
    vec2f(0.0, 2.0)
  );
  
  var output: VertexOutput;
  output.position = vec4f(pos[vertexIndex], 0.0, 1.0);
  output.uv = uv[vertexIndex];
  return output;
}
`;

/**
 * Creates a raymarching fragment shader with injected LLM-generated SDF scene
 */
export function createFragmentShader(llmCode: string = ''): string {
  return /* wgsl */ `
struct Uniforms {
  time: f32,
  resolution: vec2f,
  mouse: vec2f,
  cameraPos: vec3f,
  cameraTarget: vec3f,
};

@group(0) @binding(0) var<uniform> uniforms: Uniforms;

// ============================================
// RAYMARCHING CONSTANTS
// ============================================
const MAX_STEPS: i32 = 100;
const MAX_DIST: f32 = 100.0;
const SURF_DIST: f32 = 0.001;
const PI: f32 = 3.14159265359;

// ============================================
// MATERIAL STRUCT (distance + albedo color)
// ============================================
struct Material {
  dist:  f32,
  color: vec3f,
};

// ============================================
// UTILITY FUNCTIONS
// ============================================
fn rotate2d(angle: f32) -> mat2x2f {
  let c = cos(angle);
  let s = sin(angle);
  return mat2x2f(c, -s, s, c);
}

// ============================================
// SDF PRIMITIVES  (return f32 distance only)
// ============================================
fn sdSphere(p: vec3f, r: f32) -> f32 {
  return length(p) - r;
}

fn sdBox(p: vec3f, b: vec3f) -> f32 {
  let q = abs(p) - b;
  return length(max(q, vec3f(0.0))) + min(max(q.x, max(q.y, q.z)), 0.0);
}

fn sdPlane(p: vec3f, n: vec3f, h: f32) -> f32 {
  return dot(p, n) + h;
}

fn sdTorus(p: vec3f, t: vec2f) -> f32 {
  let q = vec2f(length(p.xz) - t.x, p.y);
  return length(q) - t.y;
}

fn sdCylinder(p: vec3f, r: f32, h: f32) -> f32 {
  let d = abs(vec2f(length(p.xz), p.y)) - vec2f(r, h);
  return min(max(d.x, d.y), 0.0) + length(max(d, vec2f(0.0)));
}

fn sdCapsule(p: vec3f, a: vec3f, b: vec3f, r: f32) -> f32 {
  let ab = b - a;
  let ap = p - a;
  let t = clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0);
  let c = a + t * ab;
  return length(p - c) - r;
}

// ============================================
// MATERIAL OPERATIONS  (combine Material pairs)
// ============================================

// Union: keep the closer surface
fn matUnion(a: Material, b: Material) -> Material {
  if (a.dist < b.dist) { return a; } else { return b; }
}

// Subtraction: d1 cut from d2
fn matSubtract(d1: Material, d2: Material) -> Material {
  var r = d2;
  r.dist = max(-d1.dist, d2.dist);
  return r;
}

// Intersection
fn matIntersect(a: Material, b: Material) -> Material {
  if (a.dist > b.dist) { return a; } else { return b; }
}

// Smooth union with color blend
fn matSmoothUnion(a: Material, b: Material, k: f32) -> Material {
  let h = clamp(0.5 + 0.5 * (b.dist - a.dist) / k, 0.0, 1.0);
  var r: Material;
  r.dist  = mix(b.dist,  a.dist,  h) - k * h * (1.0 - h);
  r.color = mix(b.color, a.color, h);
  return r;
}

// Legacy scalar operations (still usable inside LLM code)
fn opUnion(d1: f32, d2: f32) -> f32       { return min(d1, d2); }
fn opSubtract(d1: f32, d2: f32) -> f32    { return max(-d1, d2); }
fn opIntersect(d1: f32, d2: f32) -> f32   { return max(d1, d2); }
fn opSmoothUnion(d1: f32, d2: f32, k: f32) -> f32 {
  let h = clamp(0.5 + 0.5 * (d2 - d1) / k, 0.0, 1.0);
  return mix(d2, d1, h) - k * h * (1.0 - h);
}
fn opRound(d: f32, r: f32) -> f32         { return d - r; }
fn opRepeat(p: vec3f, c: vec3f) -> vec3f  {
  return p - c * floor(p / c) - 0.5 * c;
}

// ============================================
// SCENE DEFINITION (LLM generates this)
// The function receives point p and must:
//   - Build Material objects: Material(dist, color)
//   - Combine them with matUnion / matSmoothUnion / etc.
//   - Assign the final result to mat
// ============================================
fn sceneSDF(p: vec3f) -> Material {
  var mat: Material;
  mat.dist  = MAX_DIST;
  mat.color = vec3f(0.9, 0.85, 0.8); // default white/cream

  // LLM GENERATED SCENE CODE
  ${llmCode || `
  // Default scene: white sphere on a grey plane
  let sphereDist = sdSphere(p - vec3f(0.0, 1.0, 0.0), 1.0);
  let planeDist  = sdPlane(p, vec3f(0.0, 1.0, 0.0), 0.0);

  let sphere = Material(sphereDist, vec3f(0.9, 0.85, 0.8));
  let plane  = Material(planeDist,  vec3f(0.4, 0.42, 0.45));
  mat = matUnion(sphere, plane);
  `}
  // END LLM GENERATED CODE

  return mat;
}

// ============================================
// RAYMARCHING ENGINE
// ============================================
fn rayMarch(ro: vec3f, rd: vec3f) -> Material {
  var d0: f32 = 0.0;
  var mat: Material;
  mat.dist  = MAX_DIST;
  mat.color = vec3f(0.0);

  for (var i: i32 = 0; i < MAX_STEPS; i++) {
    let p  = ro + rd * d0;
    let m  = sceneSDF(p);
    d0    += m.dist;
    if (d0 > MAX_DIST || abs(m.dist) < SURF_DIST) {
      mat = m;
      mat.dist = d0;
      break;
    }
  }

  return mat;
}

fn getNormal(p: vec3f) -> vec3f {
  let e = 0.001;
  let n = vec3f(
    sceneSDF(p + vec3f(e, 0.0, 0.0)).dist - sceneSDF(p - vec3f(e, 0.0, 0.0)).dist,
    sceneSDF(p + vec3f(0.0, e, 0.0)).dist - sceneSDF(p - vec3f(0.0, e, 0.0)).dist,
    sceneSDF(p + vec3f(0.0, 0.0, e)).dist - sceneSDF(p - vec3f(0.0, 0.0, e)).dist
  );
  return normalize(n);
}

fn getSoftShadow(ro: vec3f, rd: vec3f, mint: f32, maxt: f32, k: f32) -> f32 {
  var res: f32 = 1.0;
  var t: f32 = mint;
  
  for (var i: i32 = 0; i < 32; i++) {
    let h = sceneSDF(ro + rd * t).dist;
    res = min(res, k * h / t);
    t += clamp(h, 0.02, 0.25);
    if (res < 0.001 || t > maxt) {
      break;
    }
  }
  
  return clamp(res, 0.0, 1.0);
}

fn getAO(p: vec3f, n: vec3f) -> f32 {
  var ao: f32 = 0.0;
  var step: f32 = 0.01;
  
  for (var i: i32 = 1; i <= 5; i++) {
    let dist = step * f32(i);
    ao += (dist - sceneSDF(p + n * dist).dist) / dist;
  }
  
  return 1.0 - clamp(ao * 0.2, 0.0, 1.0);
}

// ============================================
// MAIN FRAGMENT SHADER
// ============================================
@fragment
fn main(@location(0) uv: vec2f) -> @location(0) vec4f {
  // Normalized coordinates (-1 to 1, aspect corrected)
  let aspect = uniforms.resolution.x / uniforms.resolution.y;
  let coord = (uv * 2.0 - 1.0) * vec2f(aspect, 1.0);
  
  // Camera setup (driven by CameraControls)
  let camPos = uniforms.cameraPos;
  let targetVec3 = uniforms.cameraTarget;
  
  // Camera matrix
  let forward = normalize(targetVec3 - camPos);
  let right = normalize(cross(vec3f(0.0, 1.0, 0.0), forward));
  let up = cross(forward, right);
  
  // Ray direction
  let rd = normalize(coord.x * right + coord.y * up + 1.5 * forward);
  
  // Raymarching
  let hit = rayMarch(camPos, rd);
  
  var color = vec3f(0.02, 0.02, 0.05); // Background
  
  if (hit.dist < MAX_DIST) {
    let p = camPos + rd * hit.dist;
    let n = getNormal(p);
    
    // Lighting
    let lightPos = vec3f(3.0, 5.0, 2.0);
    let lightDir = normalize(lightPos - p);
    
    // Diffuse
    let diff = max(dot(n, lightDir), 0.0);
    
    // Specular
    let viewDir = normalize(camPos - p);
    let halfDir = normalize(lightDir + viewDir);
    let spec = pow(max(dot(n, halfDir), 0.0), 32.0);
    
    // Shadows & AO
    let shadow = getSoftShadow(p + n * 0.01, lightDir, 0.01, 10.0, 16.0);
    let ao = getAO(p, n);
    
    // Material color from scene
    let diffColor = hit.color;
    
    // Final shading
    let ambient = vec3f(0.1, 0.12, 0.15);
    color = ambient * ao * diffColor
          + diffColor * diff * shadow
          + vec3f(1.0) * spec * shadow * 0.3;
    
    // Fog
    let fog = 1.0 - exp(-hit.dist * 0.05);
    color = mix(color, vec3f(0.02, 0.02, 0.05), fog);
  }
  
  // Gamma correction
  color = pow(color, vec3f(0.4545));
  
  return vec4f(color, 1.0);
}
`;
}

// Default fragment shader (with no LLM code)
export const defaultFragmentShader = createFragmentShader('');
