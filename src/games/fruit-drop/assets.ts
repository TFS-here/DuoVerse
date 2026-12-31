"use client";

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  FRUIT_IDS,
  FRUIT_META,
  type FruitId,
} from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Photorealistic CC0 Poly Haven scanned 3D fruit asset bank (`public/models/fruits/*.glb`).
 * Optimized via `@gltf-transform/cli` (`quantize` + `webp` 512px) — native GLTFLoader decoding,
 * zero external runtime decoders, zero CDN fetches, cached once per session across all 12 levels.
 */

export interface FruitAssetBank {
  buildFruitMesh: (fruitId: FruitId, radius: number, castShadow: boolean) => THREE.Group;
  getJuiceColor: (fruitId: FruitId) => THREE.Color;
  dispose: () => void;
}

interface NormalizedPrototype {
  template: THREE.Group;
  maxHalfExtent: number;
  center: THREE.Vector3;
  baseRotX: number;
  baseRotY: number;
  baseRotZ: number;
}

const FRUIT_SHOWCASE_ANGLES: Readonly<Record<FruitId, [number, number, number]>> = {
  apple: [0.22, 0.4, 0.08],
  lemon: [0.25, 0.25, -0.35],
  kiwi: [0.18, 0.5, 0.14],
  lime: [0.2, 0.3, -0.22],
  pomegranate: [0.28, 0.6, 0.06],
  pear: [0.16, 0.35, -0.06],
  avocado: [0.22, 0.55, 0.12],
  lychee: [0.22, 0.4, 0.05],
};

let sharedPrototypesPromise: Promise<Record<FruitId, NormalizedPrototype>> | null = null;

function loadPrototypesOnce(): Promise<Record<FruitId, NormalizedPrototype>> {
  if (sharedPrototypesPromise) return sharedPrototypesPromise;

  const loader = new GLTFLoader();
  const box = new THREE.Box3();
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();

  sharedPrototypesPromise = Promise.all(
    FRUIT_IDS.map(async (id) => {
      const gltf = await loader.loadAsync(`/models/fruits/${id}.glb`);
      const root = gltf.scene;
      root.updateMatrixWorld(true);
      box.setFromObject(root);
      box.getSize(size);
      box.getCenter(center);

      const maxDim = Math.max(size.x, size.y, size.z, 0.0001);
      const [rx, ry, rz] = FRUIT_SHOWCASE_ANGLES[id];

      // Preserve crisp PBR texture filtering on close-up fruit silhouettes
      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.envMapIntensity = 1.0;
            if (mat.map) mat.map.anisotropy = 4;
          }
        }
      });

      const proto: NormalizedPrototype = {
        template: root,
        maxHalfExtent: maxDim / 2,
        center: center.clone(),
        baseRotX: rx,
        baseRotY: ry,
        baseRotZ: rz,
      };
      return [id, proto] as const;
    }),
  ).then((entries) => Object.fromEntries(entries) as Record<FruitId, NormalizedPrototype>);

  sharedPrototypesPromise.catch(() => {
    sharedPrototypesPromise = null;
  });

  return sharedPrototypesPromise;
}

export async function loadFruitAssetBank(): Promise<FruitAssetBank> {
  const prototypes = await loadPrototypesOnce();
  const juiceColors: Record<FruitId, THREE.Color> = Object.fromEntries(
    FRUIT_IDS.map((id) => [id, new THREE.Color(FRUIT_META[id].color)]),
  ) as Record<FruitId, THREE.Color>;

  function buildFruitMesh(fruitId: FruitId, radius: number, castShadow: boolean): THREE.Group {
    const proto = prototypes[fruitId];
    const wrapper = new THREE.Group();
    const inner = proto.template.clone(true);

    // Center & scale so every scanned fruit fits tightly inside its physics sphere
    const targetScale = (radius * 1.08) / proto.maxHalfExtent;
    inner.position.set(
      -proto.center.x * targetScale,
      -proto.center.y * targetScale,
      -proto.center.z * targetScale,
    );
    inner.scale.setScalar(targetScale);
    inner.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = castShadow;
        obj.receiveShadow = true;
      }
    });

    const oriented = new THREE.Group();
    oriented.rotation.set(proto.baseRotX, proto.baseRotY, proto.baseRotZ);
    oriented.add(inner);
    wrapper.add(oriented);
    return wrapper;
  }

  return {
    buildFruitMesh,
    getJuiceColor: (id) => juiceColors[id],
    dispose: () => {
      // Prototypes stay cached across level restarts; `clearStage()` removes clones before scene disposal.
    },
  };
}
