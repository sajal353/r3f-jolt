import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import {
  CanvasTexture,
  CatmullRomCurve3,
  DoubleSide,
  FrontSide,
  Matrix4,
  RepeatWrapping,
  SRGBColorSpace,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  type Curve,
  type InstancedMesh,
  type Texture,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { useBox } from "@/Jolt/useBox";
import { useRope, type RopeApi, type UseRopeOptions } from "@/Jolt/useRope";
import type { Vec3Tuple } from "@/Jolt/types";
import { Controls, Floor, Hud, Tag } from "../../shared/Stage";
import { Ball } from "../../shared/Ball";
import { useShots } from "../../shared/shots";

const POST_HEIGHT = 4;
const POST_LEFT = -7;
const POST_RIGHT = -3;
const PIN_HEIGHT = POST_HEIGHT - 0.25;
// Pins sit just off a post's face, so the rope never drapes over it.
const PIN_INSET = 0.15;
const BEAM_HEIGHT = 5;
const POLE_X = 0.5;
const ROOT_HEIGHT = BEAM_HEIGHT - 0.3;
const SIDE_OFFSET = 0.2;
const SPRING_BAR_X = 5;
const LEAD = 0.3;
const CHAIN_BAR_X = 8.5;
const LINKS = 16;
const HANG_ROOT = BEAM_HEIGHT - 0.05;
/** Where the chain and the braid are built to, so they swing in. */
const HANG_REACH: Vec3Tuple = [1.2, -2.3, 0];
const HANG_LENGTH = Math.hypot(HANG_REACH[0], HANG_REACH[1]);
type Drawn = "tube" | "ribbon" | "line";
const RENDERS: Drawn[] = ["tube", "ribbon", "line"];

type Register = (api: RopeApi) => () => void;

/** Lists a rope with the scene while it is mounted. */
const useRegistered = (api: RopeApi | undefined, register: Register) => {
  useEffect(() => {
    if (api) return register(api);
  }, [api, register]);
};

const Block = ({
  position,
  size,
  color = "#6d4c41",
}: {
  position: Vec3Tuple;
  size: Vec3Tuple;
  color?: string;
}) => {
  const [ref] = useBox({ position, size, motionType: "static" });

  return (
    <mesh ref={ref} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
};

/** White with one dark band along the rope, so a twist shows as the band winding round. */
const useStripes = () => {
  const [texture] = useState(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 4;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, 32, 4);
    context.fillStyle = "#2b2b2b";
    context.fillRect(0, 0, 8, 4);
    const stripes = new CanvasTexture(canvas);
    stripes.wrapS = RepeatWrapping;
    stripes.wrapT = RepeatWrapping;
    stripes.colorSpace = SRGBColorSpace;
    return stripes;
  });

  useEffect(() => () => texture.dispose(), [texture]);
  return texture;
};

/** A striped tube or ribbon; as lines, dots for the vertices too. */
const Rope = ({
  color,
  stripes,
  onCreate,
  ...options
}: UseRopeOptions & { color: string; stripes: Texture; onCreate: Register }) => {
  const [ref, api] = useRope(options);
  useRegistered(api, onCreate);

  if (options.render === "line") {
    return (
      <group ref={ref}>
        {api && (
          <>
            <lineSegments geometry={api.geometry}>
              <lineBasicMaterial color={color} />
            </lineSegments>
            <points geometry={api.geometry}>
              <pointsMaterial color={color} size={0.07} />
            </points>
          </>
        )}
      </group>
    );
  }

  return (
    <group ref={ref}>
      {api && (
        <mesh geometry={api.geometry} castShadow>
          <meshStandardMaterial
            color={color}
            map={stripes}
            side={options.render === "ribbon" ? DoubleSide : FrontSide}
          />
        </mesh>
      )}
    </group>
  );
};

/** A pigtail: a straight lead down from the bar, then a helix. */
const pigtail = (x: number, z: number): Curve<Vector3> => {
  const root = BEAM_HEIGHT - 0.05;
  const points = [new Vector3(x, root, z)];
  for (let step = 0; step <= 48; step += 1) {
    const turn = (step / 48) * Math.PI * 2 * 4;
    points.push(
      new Vector3(
        x + Math.cos(turn) * 0.12 - 0.12,
        root - LEAD - step * 0.04,
        z + Math.sin(turn) * 0.12,
      ),
    );
  }
  return new CatmullRomCurve3(points);
};

/** A rope from under the bar, built out to one side so it swings in. */
const hanging = (x: number): Vec3Tuple[] => [
  [x, HANG_ROOT, 0],
  [x + HANG_REACH[0], HANG_ROOT + HANG_REACH[1], 0],
];

/** Torus links placed by `getSegmentMatrix`, each a quarter turn from the last. */
const Chain = ({ onCreate }: { onCreate: Register }) => {
  const [, api] = useRope({
    points: hanging(CHAIN_BAR_X - 0.6),
    segments: LINKS,
    pinned: "start",
    render: "none",
    radius: 0.04,
    iterations: 10,
    linearDamping: 0.2,
  });
  useRegistered(api, onCreate);
  const links = useRef<InstancedMesh>(null);

  const [scratch] = useState(() => ({
    matrix: new Matrix4(),
    quarter: new Matrix4().makeRotationZ(Math.PI / 2),
  }));
  // A ring round the segment's +Z, stretched along it to overlap its neighbours.
  const [link] = useState(() => {
    const segment = HANG_LENGTH / LINKS;
    return new TorusGeometry(0.5, 0.12, 8, 20)
      .rotateX(Math.PI / 2)
      .scale(segment * 0.75, segment * 0.75, segment * 1.3);
  });
  useEffect(() => () => link.dispose(), [link]);

  useFrame(function placeLinks() {
    const mesh = links.current;
    if (!api || !mesh) return;
    for (let segment = 0; segment < api.segmentCount; segment += 1) {
      api.getSegmentMatrix(segment, scratch.matrix);
      if (segment % 2 === 1) scratch.matrix.multiply(scratch.quarter);
      mesh.setMatrixAt(segment, scratch.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });

  return (
    <instancedMesh ref={links} args={[link, undefined, LINKS]} castShadow frustumCulled={false}>
      <meshStandardMaterial color="#b0b6bb" metalness={0.8} roughness={0.35} />
    </instancedMesh>
  );
};

/** Three strands twisted round +Z, modelled at the rope's length. */
const createBraid = (length: number) => {
  const strands = [0, 1, 2].map(function twistStrand(strand) {
    const phase = (strand / 3) * Math.PI * 2;
    const points = Array.from({ length: 401 }, (_, step) => {
      const z = (step / 400) * length;
      const turn = (z / 0.14) * Math.PI * 2 + phase;
      return new Vector3(Math.cos(turn) * 0.028, Math.sin(turn) * 0.028, z);
    });
    return new TubeGeometry(new CatmullRomCurve3(points), 480, 0.024, 6, false);
  });
  const braid = mergeGeometries(strands)!;
  strands.forEach((strand) => strand.dispose());
  return braid;
};

/** A braided rope: the model above, bent along the rope every frame. */
const Braid = ({ onCreate }: { onCreate: Register }) => {
  const [braid] = useState(() => createBraid(HANG_LENGTH));
  useEffect(() => () => braid.dispose(), [braid]);
  const [ref, api] = useRope({
    points: hanging(CHAIN_BAR_X + 0.5),
    segments: 20,
    pinned: "start",
    render: braid,
    smoothing: 2,
    radius: 0.05,
    iterations: 10,
    linearDamping: 0.3,
  });
  useRegistered(api, onCreate);

  return (
    <group ref={ref}>
      {api && (
        <mesh geometry={api.geometry} castShadow>
          <meshStandardMaterial color="#c8a26b" roughness={0.85} />
        </mesh>
      )}
    </group>
  );
};

export const RopeScene = () => {
  const [ropes, setRopes] = useState<RopeApi[]>([]);
  const [round, setRound] = useState(0);
  const [render, setRender] = useState<Drawn>("tube");
  const build = `${render}-${round}`;
  const stripes = useStripes();
  const drawn = { render, stripes, smoothing: render === "line" ? 0 : 2 };
  const [readout, setReadout] = useState("");
  const shots = useShots();
  const curls = useMemo(
    () => [pigtail(SPRING_BAR_X - 0.6, 0), pigtail(SPRING_BAR_X + 0.6, 0)],
    [],
  );

  const register = useMemo<Register>(
    () => (api) => {
      setRopes((current) => [...current, api]);
      return () => setRopes((current) => current.filter((rope) => rope !== api));
    },
    [],
  );

  const [catenary, setCatenary] = useState<RopeApi>();
  const registerCatenary = useMemo<Register>(
    () => (api) => {
      setCatenary(api);
      const unregister = register(api);
      return () => {
        setCatenary(undefined);
        unregister();
      };
    },
    [register],
  );

  useFrame(function readLength() {
    if (!catenary) return;
    const text = `rest ${catenary.restLength.toFixed(2)} m · now ${catenary.length().toFixed(2)} m`;
    if (text !== readout) setReadout(text);
  });

  // An impulse is shared by every vertex, so scale it to give each the same kick.
  const shove = () => {
    for (const rope of ropes) {
      rope.applyImpulse([0, rope.vertexCount, -2 * rope.vertexCount]);
    }
  };

  return (
    <>
      <Floor size={40} />

      <Block position={[POST_LEFT, POST_HEIGHT / 2, 0]} size={[0.2, POST_HEIGHT, 0.2]} />
      <Block position={[POST_RIGHT, POST_HEIGHT / 2, 0]} size={[0.2, POST_HEIGHT, 0.2]} />
      <Rope
        key={`catenary-${build}`}
        {...drawn}
        color="#f5cba7"
        onCreate={registerCatenary}
        points={[
          [POST_LEFT + PIN_INSET, PIN_HEIGHT, 0],
          [(POST_LEFT + POST_RIGHT) / 2, PIN_HEIGHT - 1.7, 0],
          [POST_RIGHT - PIN_INSET, PIN_HEIGHT, 0],
        ]}
        segments={40}
        pinned="both"
        lra="geodesic"
        radius={0.035}
        iterations={10}
        linearDamping={0.3}
      />

      <Block position={[POLE_X, BEAM_HEIGHT / 2, 0]} size={[0.2, BEAM_HEIGHT, 0.2]} />
      {/*
        Built straight out either side of the pole: the hinged rope swings past
        it, the clamped cable holds.
      */}
      <Rope
        key={`hinged-${build}`}
        {...drawn}
        color="#e59866"
        onCreate={register}
        points={[
          [POLE_X, ROOT_HEIGHT, -SIDE_OFFSET],
          [POLE_X + 2, ROOT_HEIGHT, -SIDE_OFFSET],
        ]}
        segments={20}
        pinned="start"
        radius={0.035}
        iterations={10}
        linearDamping={0.3}
      />
      <Rope
        key={`clamped-${build}`}
        {...drawn}
        color="#5dade2"
        onCreate={register}
        points={[
          [POLE_X, ROOT_HEIGHT, SIDE_OFFSET],
          [POLE_X + 2, ROOT_HEIGHT, SIDE_OFFSET],
        ]}
        segments={20}
        pinned="start"
        clamp
        bendCompliance={1e-5}
        iterations={10}
        radius={0.05}
      />

      <Block
        position={[SPRING_BAR_X, BEAM_HEIGHT + 0.1, 0]}
        size={[2.2, 0.2, 0.2]}
        color="#7f8c8d"
      />
      {curls.map((curve, index) => (
        <Rope
          key={`curl-${build}-${index}`}
          {...drawn}
          color={index === 0 ? "#af7ac5" : "#bdc3c7"}
          onCreate={register}
          curve={curve}
          segments={60}
          pinned="start"
          clamp
          curl={index === 0}
          bendCompliance={1e-4}
          radius={0.03}
          iterations={10}
          linearDamping={0.5}
        />
      ))}

      <Block
        position={[CHAIN_BAR_X, BEAM_HEIGHT + 0.1, 0]}
        size={[2.2, 0.2, 0.2]}
        color="#7f8c8d"
      />
      <Chain key={`chain-${round}`} onCreate={register} />
      <Braid key={`braid-${round}`} onCreate={register} />

      {shots.map((shot) => (
        <Ball key={shot.id} shot={shot} />
      ))}

      <Tag position={[(POST_LEFT + POST_RIGHT) / 2, POST_HEIGHT + 0.25, 0]}>
        catenary · lra
      </Tag>
      <Tag position={[POLE_X + 1, BEAM_HEIGHT + 0.5, 0]}>hinged · clamp</Tag>
      <Tag position={[SPRING_BAR_X, BEAM_HEIGHT + 0.7, 0]}>curl · straight</Tag>
      <Tag position={[CHAIN_BAR_X, BEAM_HEIGHT + 0.7, 0]}>instanced · bent mesh</Tag>

      <Controls position={[0, -0.8, 3]}>
        <button onClick={shove}>shove</button>
        <button onClick={() => setRound((count) => count + 1)}>rebuild</button>
        {RENDERS.map((each) => (
          <button key={each} aria-pressed={render === each} onClick={() => setRender(each)}>
            {each}
          </button>
        ))}
      </Controls>
      <Hud position={[(POST_LEFT + POST_RIGHT) / 2, 1.2, 0]}>{readout}</Hud>
    </>
  );
};
