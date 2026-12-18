import { describe, expect, it, vi } from "vitest";
import {
  MeshStandardMaterial,
  ShaderLib,
  Vector3,
  type WebGLProgramParametersWithUniforms,
  type WebGLRenderer,
} from "three";
import { createHairStrands, mixStrands, smoothstep } from "@/Jolt/internal/hairStrands";
import { countTypedArrays } from "./harness";

/** Guide roots on a 4 × 4 grid, 5 cm apart. */
const roots = new Float32Array(
  Array.from({ length: 16 }, (_, index) => [(index % 4) * 0.05, 0, Math.floor(index / 4) * 0.05]).flat(),
);

const rootOf = (guide: number) => new Vector3(roots[guide * 3], roots[guide * 3 + 1], roots[guide * 3 + 2]);

/** Guides hanging straight down from their roots, `points` each, 4 cm apart. */
const hanging = (points: number) => {
  const positions = new Float32Array(16 * points * 3);
  for (let guide = 0; guide < 16; guide += 1) {
    for (let point = 0; point < points; point += 1) {
      const at = (guide * points + point) * 3;
      positions[at] = roots[guide * 3];
      positions[at + 1] = -0.04 * point;
      positions[at + 2] = roots[guide * 3 + 2];
    }
  }
  return positions;
};

const compile = (material: MeshStandardMaterial | { onBeforeCompile: MeshStandardMaterial["onBeforeCompile"] }, vertexShader: string) => {
  const shader = { vertexShader, fragmentShader: "", uniforms: {} } as unknown as WebGLProgramParametersWithUniforms;
  material.onBeforeCompile(shader, {} as WebGLRenderer);
  return shader;
};

describe("mixStrands", () => {
  it("spreads each strand from its guide towards that guide's two nearest", () => {
    const mix = mixStrands(roots, 500, 3);
    for (let strand = 0; strand < 500; strand += 1) {
      const [owner, first, second] = mix.guides.subarray(strand * 3, strand * 3 + 3);
      const weights = Array.from(mix.weights.subarray(strand * 3, strand * 3 + 3));
      expect(weights.every((weight) => weight >= 0)).toBe(true);
      expect(weights[0] + weights[1] + weights[2]).toBeCloseTo(1, 6);

      const nearest = Array.from({ length: 16 }, (_, guide) => guide)
        .filter((guide) => guide !== owner)
        .map((guide) => rootOf(guide).distanceTo(rootOf(owner)));
      const closest = Math.min(...nearest);
      expect(rootOf(first).distanceTo(rootOf(owner))).toBeCloseTo(closest, 6);
      expect(rootOf(second).distanceTo(rootOf(owner))).toBeCloseTo(closest, 6);
    }
  });

  it("spreads the same way from the same seed, another way from another", () => {
    const first = mixStrands(roots, 50, 9);
    expect(Array.from(mixStrands(roots, 50, 9).weights)).toEqual(Array.from(first.weights));
    expect(Array.from(mixStrands(roots, 50, 10).weights)).not.toEqual(Array.from(first.weights));
  });

  it("gives every guide strands, in no order of guide", () => {
    const mix = mixStrands(roots, 1600, 1);
    const owners = Array.from({ length: 1600 }, (_, strand) => mix.guides[strand * 3]);
    for (let guide = 0; guide < 16; guide += 1) {
      expect(owners.filter((owner) => owner === guide).length).toBeGreaterThan(50);
    }
    // The first tenth, what a far level of detail draws, still covers the head.
    expect(new Set(owners.slice(0, 160)).size).toBe(16);
  });
});

describe("createHairStrands", () => {
  it("lays out a ribbon per strand, two vertices a point, curved between guide points", () => {
    const strands = createHairStrands(roots, 5, { count: 10, smoothing: 2 });
    const points = (5 - 1) * 3 + 1;
    const { geometry } = strands;
    expect(geometry.getAttribute("hairPoint").count).toBe(10 * points * 2);
    expect(geometry.getIndex()!.count).toBe(10 * (points - 1) * 6);

    const point = geometry.getAttribute("hairPoint");
    expect([point.getX(0), point.getY(0), point.getX(1), point.getY(1)]).toEqual([0, -1, 0, 1]);
    expect(point.getX(points * 2 - 1)).toBe(1);
    const guide = geometry.getAttribute("hairGuide");
    const weight = geometry.getAttribute("hairWeight");
    expect(weight.getX(0) + weight.getY(0) + weight.getZ(0)).toBeCloseTo(1, 6);
    expect(guide.getX(0)).toBe(guide.getX(points * 2 - 1));
    strands.dispose();
  });

  it("writes the guides' points to its texture and bounds them", () => {
    const strands = createHairStrands(roots, 4, { count: 10, width: 0.002 });
    const positions = hanging(4);
    strands.writeGuides(positions);

    const material = new MeshStandardMaterial();
    strands.patchMaterial(material);
    const shader = compile(material, ShaderLib.standard.vertexShader);
    const data = (shader.uniforms.hairGuides.value as { image: { data: Float32Array } }).image.data;
    for (let point = 0; point < 64; point += 1) {
      expect(Array.from(data.subarray(point * 4, point * 4 + 3))).toEqual(
        Array.from(positions.subarray(point * 3, point * 3 + 3)),
      );
    }

    strands.setView(new Vector3(0, 0, 5), { count: 10, width: 0.002 });
    const sphere = strands.geometry.boundingSphere!;
    for (let point = 0; point < 64; point += 1) {
      const at = new Vector3().fromArray(positions, point * 3);
      expect(at.distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius);
    }
    strands.dispose();
  });

  it("draws fewer strands with distance, down to minFraction", () => {
    const strands = createHairStrands(roots, 4, {
      count: 1000,
      smoothing: 0,
      lod: { near: 2, far: 10, minFraction: 0.2 },
    });
    strands.writeGuides(hanging(4));
    const perStrand = 3 * 6;
    const drawnAt = (distance: number) => {
      strands.setView(new Vector3(distance, -0.06, 0.075), { count: 1000 });
      return strands.geometry.drawRange.count / perStrand;
    };
    expect(drawnAt(1)).toBe(1000);
    expect(drawnAt(6)).toBeLessThan(1000);
    expect(drawnAt(6)).toBeGreaterThan(200);
    expect(drawnAt(8)).toBeLessThan(drawnAt(6));
    expect(drawnAt(20)).toBe(200);
    expect(smoothstep(2, 10, 6)).toBeCloseTo(0.5, 6);
    strands.dispose();
  });

  it("patches a material once, after its own onBeforeCompile, and the shadow's", () => {
    const strands = createHairStrands(roots, 4, { count: 10 });
    const material = new MeshStandardMaterial();
    const own = vi.fn();
    material.onBeforeCompile = own;
    strands.patchMaterial(material);
    strands.patchMaterial(material);
    strands.patchMaterial(null);

    const shader = compile(material, ShaderLib.standard.vertexShader);
    expect(own).toHaveBeenCalledTimes(1);
    expect(shader.vertexShader).toContain("void hairStrand(");
    expect(shader.vertexShader).not.toContain("#include <begin_vertex>");
    expect(shader.vertexShader).not.toContain("#include <beginnormal_vertex>");
    expect(shader.vertexShader.match(/void hairStrand\(/g)).toHaveLength(1);
    expect(Object.keys(shader.uniforms)).toEqual(
      expect.arrayContaining(["hairGuides", "hairShape", "hairEye", "hairLayout"]),
    );
    expect(material.customProgramCacheKey()).toBe("r3f-jolt-hair");

    const depth = compile(strands.depthMaterial, ShaderLib.depth.vertexShader);
    expect(depth.vertexShader).toContain("hairStrand(transformed");
    strands.dispose();
  });

  it("patches a material kept across a rebuild once, with the new hair's textures", () => {
    const first = createHairStrands(roots, 4, { count: 10 });
    const material = new MeshStandardMaterial();
    const own = vi.fn();
    material.onBeforeCompile = own;
    first.patchMaterial(material);
    first.dispose();
    const second = createHairStrands(roots, 4, { count: 10 });
    second.patchMaterial(material);

    const shader = compile(material, ShaderLib.standard.vertexShader);
    expect(own).toHaveBeenCalledTimes(1);
    expect(shader.vertexShader.match(/void hairStrand\(/g)).toHaveLength(1);
    expect(shader.vertexShader.match(/uniform highp sampler2D hairGuides;/g)).toHaveLength(1);
    expect(shader.uniforms.hairGuides).toBe(compile(second.depthMaterial, ShaderLib.depth.vertexShader).uniforms.hairGuides);
    second.dispose();
  });

  it("writes and views without building typed arrays", async () => {
    const strands = createHairStrands(roots, 4, { count: 2000, lod: { near: 1, far: 5 } });
    const positions = hanging(4);
    const eye = new Vector3();
    const built = await countTypedArrays(async function drawFrames() {
      for (let frame = 0; frame < 200; frame += 1) {
        positions[0] = Math.sin(frame);
        strands.writeGuides(positions);
        strands.setView(eye.set(frame / 20, 0, 1), { count: 2000, clump: frame / 200 });
      }
    });
    expect(built).toBe(0);
    strands.dispose();
  });
});
