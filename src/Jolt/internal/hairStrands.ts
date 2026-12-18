import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  DoubleSide,
  FloatType,
  MeshDepthMaterial,
  NearestFilter,
  RGBADepthPacking,
  RGBAFormat,
  Sphere,
  Vector2,
  Vector3,
  Vector4,
  type Material,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { seededRandom } from "./hairBuild";

/** Strands drawn between the guides, built on the GPU from the simulated ones. */
export interface HairStrandsRender {
  /** How many, each blended from three neighbouring guides. */
  count: number;
  /** Half the ribbon's width at the root, metres. Default 0.0008. Live. */
  width?: number;
  /** Half its width at the tip. Default a quarter of `width`. Live. */
  tipWidth?: number;
  /** 0 spreads strands evenly between guides; 1 gathers each onto its own guide by the tip. Default 0.3. Live. */
  clump?: number;
  /** Points drawn between each two guide vertices, on a curve through them. Default 2. */
  smoothing?: number;
  /** The same seed spreads strands the same way. Default 1. */
  seed?: number;
  /** All strands within `near` metres of the camera, `minFraction` of them beyond `far`. */
  lod?: { near: number; far: number; minFraction?: number };
}

const DEFAULT_WIDTH = 0.0008;
const DEFAULT_CLUMP = 0.3;
const DEFAULT_SMOOTHING = 2;
const DEFAULT_MIN_FRACTION = 0.1;
const TEXTURE_WIDTH = 1024;
const PROGRAM_KEY = "r3f-jolt-hair";
/** Catmull-Rom can swing a little past the guides it blends. */
const BOUNDS_MARGIN = 1.05;

const DECLARATIONS = /* glsl */ `
uniform highp sampler2D hairGuides;
uniform vec4 hairShape;
uniform vec3 hairEye;
uniform vec2 hairLayout;
attribute vec3 hairGuide;
attribute vec3 hairWeight;
attribute vec2 hairPoint;

vec3 hairGuidePoint(float guide, int vertex) {
  int count = int(hairShape.x + 0.5);
  int texel = int(guide + 0.5) * count + clamp(vertex, 0, count - 1);
  int width = int(hairLayout.x + 0.5);
  return texelFetch(hairGuides, ivec2(texel % width, texel / width), 0).xyz;
}

vec3 hairBlend(int vertex, vec3 weight) {
  return weight.x * hairGuidePoint(hairGuide.x, vertex)
    + weight.y * hairGuidePoint(hairGuide.y, vertex)
    + weight.z * hairGuidePoint(hairGuide.z, vertex);
}

void hairStrand(out vec3 point, out vec3 facing) {
  float along = hairPoint.x;
  vec3 weight = mix(hairWeight, vec3(1.0, 0.0, 0.0), hairShape.w * along);
  float last = hairShape.x - 1.0;
  float at = along * last;
  int i = int(min(floor(at), last - 1.0));
  float t = at - float(i);
  vec3 p1 = hairBlend(i, weight);
  vec3 p2 = hairBlend(i + 1, weight);
  vec3 p0 = i > 0 ? hairBlend(i - 1, weight) : 2.0 * p1 - p2;
  vec3 p3 = float(i + 2) <= last ? hairBlend(i + 2, weight) : 2.0 * p2 - p1;

  vec3 b = p2 - p0;
  vec3 c = 2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3;
  vec3 d = -p0 + 3.0 * p1 - 3.0 * p2 + p3;
  vec3 centre = p1 + 0.5 * t * (b + t * (c + t * d));
  vec3 tangent = b + t * (2.0 * c + 3.0 * t * d);

  vec3 across = cross(tangent, hairEye - centre);
  if (dot(across, across) < 1e-20) across = cross(tangent, vec3(0.0, 1.0, 0.0));
  if (dot(across, across) < 1e-20) across = vec3(1.0, 0.0, 0.0);
  across = normalize(across);
  float width = mix(hairShape.y, hairShape.z, along);
  point = centre + across * hairPoint.y * width;
  facing = normalize(cross(across, tangent));
}
`;

const NORMAL_CHUNK = /* glsl */ `
vec3 hairStrandPoint;
vec3 objectNormal;
hairStrand(hairStrandPoint, objectNormal);
#ifdef USE_TANGENT
  vec3 objectTangent = vec3(tangent.xyz);
#endif
`;

const POSITION_CHUNK = /* glsl */ `
vec3 transformed;
{
  vec3 hairStrandFacing;
  hairStrand(transformed, hairStrandFacing);
}
#ifdef USE_ALPHAHASH
  vPosition = transformed;
#endif
`;

/** The guides each drawn strand blends, and how much of each, owner first. */
export interface StrandMix {
  guides: Uint32Array;
  weights: Float32Array;
}

/** The two guides nearest each guide's root. */
const neighboursOf = (roots: Float32Array) => {
  const count = roots.length / 3;
  const neighbours = new Uint32Array(count * 2);
  for (let guide = 0; guide < count; guide += 1) {
    let first = guide;
    let second = guide;
    let firstDistance = Infinity;
    let secondDistance = Infinity;
    for (let other = 0; other < count; other += 1) {
      if (other === guide) continue;
      const distance =
        (roots[other * 3] - roots[guide * 3]) ** 2 +
        (roots[other * 3 + 1] - roots[guide * 3 + 1]) ** 2 +
        (roots[other * 3 + 2] - roots[guide * 3 + 2]) ** 2;
      if (distance < firstDistance) {
        second = first;
        secondDistance = firstDistance;
        first = other;
        firstDistance = distance;
      } else if (distance < secondDistance) {
        second = other;
        secondDistance = distance;
      }
    }
    neighbours[guide * 2] = first;
    neighbours[guide * 2 + 1] = second === guide ? first : second;
  }
  return neighbours;
};

/**
 * Each drawn strand belongs to a guide and spreads, uniformly over the
 * triangle, towards its two nearest neighbours. Drawn in a random order, so any
 * first few are an even sample: what the level of detail draws.
 */
export const mixStrands = (roots: Float32Array, count: number, seed: number): StrandMix => {
  const guideCount = roots.length / 3;
  const neighbours = neighboursOf(roots);
  const random = seededRandom(seed);
  const guides = new Uint32Array(count * 3);
  const weights = new Float32Array(count * 3);

  for (let strand = 0; strand < count; strand += 1) {
    const owner = Math.min(guideCount - 1, Math.floor(random() * guideCount));
    const reach = Math.sqrt(random());
    const spread = random();
    guides[strand * 3] = owner;
    guides[strand * 3 + 1] = neighbours[owner * 2];
    guides[strand * 3 + 2] = neighbours[owner * 2 + 1];
    weights[strand * 3] = 1 - reach;
    weights[strand * 3 + 1] = reach * (1 - spread);
    weights[strand * 3 + 2] = reach * spread;
  }
  return { guides, weights };
};

const buildGeometry = (mix: StrandMix, points: number) => {
  const count = mix.guides.length / 3;
  const vertices = count * points * 2;
  const geometry = new BufferGeometry();
  const guide = new Float32Array(vertices * 3);
  const weight = new Float32Array(vertices * 3);
  const point = new Float32Array(vertices * 2);
  const uv = new Float32Array(vertices * 2);

  for (let strand = 0; strand < count; strand += 1) {
    for (let along = 0; along < points; along += 1) {
      for (let side = 0; side < 2; side += 1) {
        const vertex = (strand * points + along) * 2 + side;
        guide.set(mix.guides.subarray(strand * 3, strand * 3 + 3), vertex * 3);
        weight.set(mix.weights.subarray(strand * 3, strand * 3 + 3), vertex * 3);
        point[vertex * 2] = along / (points - 1);
        point[vertex * 2 + 1] = side === 0 ? -1 : 1;
        uv[vertex * 2] = side;
        uv[vertex * 2 + 1] = along / (points - 1);
      }
    }
  }

  const triangles = count * (points - 1) * 2;
  const index = vertices > 65535 ? new Uint32Array(triangles * 3) : new Uint16Array(triangles * 3);
  let at = 0;
  for (let strand = 0; strand < count; strand += 1) {
    for (let along = 0; along + 1 < points; along += 1) {
      const a = (strand * points + along) * 2;
      index.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], at);
      at += 6;
    }
  }

  // Three wants a position and a normal; the shader writes both.
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(vertices * 3), 3));
  geometry.setAttribute("normal", new BufferAttribute(new Float32Array(vertices * 3), 3));
  geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setAttribute("hairGuide", new BufferAttribute(guide, 3));
  geometry.setAttribute("hairWeight", new BufferAttribute(weight, 3));
  geometry.setAttribute("hairPoint", new BufferAttribute(point, 2));
  geometry.setIndex(new BufferAttribute(index, 1));
  geometry.boundingSphere = new Sphere();
  return geometry;
};

export const smoothstep = (low: number, high: number, value: number) => {
  if (high <= low) return value < low ? 0 : 1;
  const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
};

/**
 * A material's `onBeforeCompile` from before any hair patched it. Hair rebuilt
 * with its material kept patches it again, and must replace the old hair's
 * patch rather than run after it, which would declare everything twice.
 */
const ownCompile = new WeakMap<Material, Material["onBeforeCompile"]>();

/**
 * Drawn strands: a few hundred guides drive thousands of strands in one draw
 * call. Each frame only the guides' points go to the GPU, as a float texture;
 * the patched material blends each strand from its three guides, curves it
 * through them and spreads it into a ribbon facing the camera.
 */
export const createHairStrands = (
  roots: Float32Array,
  pointsPerGuide: number,
  options: HairStrandsRender,
) => {
  const guideCount = roots.length / 3;
  const smoothing = options.smoothing ?? DEFAULT_SMOOTHING;
  const points = (pointsPerGuide - 1) * (smoothing + 1) + 1;
  const mix = mixStrands(roots, options.count, options.seed ?? 1);
  const geometry = buildGeometry(mix, points);
  const indicesPerStrand = (points - 1) * 6;

  const texels = guideCount * pointsPerGuide;
  const width = Math.min(TEXTURE_WIDTH, texels);
  const height = Math.ceil(texels / width);
  const data = new Float32Array(width * height * 4);
  const texture = new DataTexture(data, width, height, RGBAFormat, FloatType);
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.needsUpdate = true;

  const uniforms = {
    hairGuides: { value: texture },
    hairShape: { value: new Vector4(pointsPerGuide, DEFAULT_WIDTH, DEFAULT_WIDTH / 4, DEFAULT_CLUMP) },
    hairEye: { value: new Vector3() },
    hairLayout: { value: new Vector2(width, height) },
  };

  const patchShader = (shader: WebGLProgramParametersWithUniforms) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${DECLARATIONS}`)
      .replace("#include <beginnormal_vertex>", NORMAL_CHUNK)
      .replace("#include <begin_vertex>", POSITION_CHUNK);
  };

  const patched = new WeakSet<Material>();
  const patchMaterial = (material: Material | null) => {
    if (!material || patched.has(material)) return;
    patched.add(material);
    const own = ownCompile.get(material) ?? material.onBeforeCompile;
    ownCompile.set(material, own);
    material.onBeforeCompile = function patchHair(shader, renderer) {
      own.call(material, shader, renderer);
      patchShader(shader);
    };
    material.customProgramCacheKey = () => PROGRAM_KEY;
    material.needsUpdate = true;
  };

  const depthMaterial = new MeshDepthMaterial({ depthPacking: RGBADepthPacking, side: DoubleSide });
  patchMaterial(depthMaterial);

  const centre = new Vector3();
  let drawn = -1;

  return {
    geometry,
    depthMaterial,
    patchMaterial,
    /** The guides' points, xyz each, guide after guide, in the hair's own space. */
    writeGuides: (positions: Readonly<Float32Array>) => {
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      for (let point = 0; point < texels; point += 1) {
        const x = positions[point * 3];
        const y = positions[point * 3 + 1];
        const z = positions[point * 3 + 2];
        data[point * 4] = x;
        data[point * 4 + 1] = y;
        data[point * 4 + 2] = z;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (z < minZ) minZ = z;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
        if (z > maxZ) maxZ = z;
      }
      texture.needsUpdate = true;
      const sphere = geometry.boundingSphere!;
      sphere.center.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
      sphere.radius =
        (Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2) * BOUNDS_MARGIN +
        uniforms.hairShape.value.y;
    },
    /** Live options, and the camera in the hair's own space. */
    setView: (eye: Readonly<Vector3>, render: HairStrandsRender) => {
      const shape = uniforms.hairShape.value;
      shape.y = render.width ?? DEFAULT_WIDTH;
      shape.z = render.tipWidth ?? shape.y / 4;
      shape.w = render.clump ?? DEFAULT_CLUMP;
      uniforms.hairEye.value.copy(eye);

      let strands = options.count;
      if (options.lod) {
        const { near, far, minFraction = DEFAULT_MIN_FRACTION } = options.lod;
        const distance = centre.copy(geometry.boundingSphere!.center).distanceTo(eye);
        const fraction = 1 - (1 - minFraction) * smoothstep(near, far, distance);
        strands = Math.max(1, Math.round(options.count * fraction));
      }
      if (strands !== drawn) {
        geometry.setDrawRange(0, strands * indicesPerStrand);
        drawn = strands;
      }
    },
    dispose: () => {
      geometry.dispose();
      texture.dispose();
      depthMaterial.dispose();
    },
  };
};

export type HairStrands = ReturnType<typeof createHairStrands>;
