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
 * Re-packed at `1024px` WebP (`quantize` + `webp`) for crisp close-up PC zoom (`2.86 MB` total).
 * Upgrades scanned `MeshStandardMaterial` clones once to fresh-washed `MeshPhysicalMaterial`
 * (`clearcoat` on glossy skins, delicate `sheen` on velvety kiwi/avocado) while preserving all
 * scanned diffuse, normal, and roughness maps intact.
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
  scaleBoost: number;
}

interface FruitLookSpec {
  angles: [number, number, number];
  scaleBoost: number;
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenColor: number;
  envMapIntensity: number;
}

const FRUIT_LOOK: Readonly<Record<FruitId, FruitLookSpec>> = {
  apple: {
    angles: [0.22, 0.42, 0.08],
    scaleBoost: 1.18,
    clearcoat: 0.44,
    clearcoatRoughness: 0.16,
    sheen: 0,
    sheenColor: 0xffffff,
    envMapIntensity: 1.18,
  },
  lemon: {
    angles: [0.24, 0.28, -0.32],
    scaleBoost: 1.24,
    clearcoat: 0.34,
    clearcoatRoughness: 0.22,
    sheen: 0,
    sheenColor: 0xffffff,
    envMapIntensity: 1.12,
  },
  kiwi: {
    angles: [0.18, 0.5, 0.14],
    scaleBoost: 1.16,
    clearcoat: 0.06,
    clearcoatRoughness: 0.48,
    sheen: 0.6,
    sheenColor: 0xc9a87c,
    envMapIntensity: 0.96,
  },
  lime: {
    angles: [0.2, 0.3, -0.22],
    scaleBoost: 1.17,
    clearcoat: 0.38,
    clearcoatRoughness: 0.2,
    sheen: 0,
    sheenColor: 0xffffff,
    envMapIntensity: 1.14,
  },
  pomegranate: {
    angles: [0.28, 0.58, 0.06],
    scaleBoost: 1.2,
    clearcoat: 0.42,
    clearcoatRoughness: 0.19,
    sheen: 0,
    sheenColor: 0xffffff,
    envMapIntensity: 1.2,
  },
  pear: {
    angles: [0.1, 0.35, -0.05],
    scaleBoost: 1.28,
    clearcoat: 0.36,
    clearcoatRoughness: 0.22,
    sheen: 0,
    sheenColor: 0xffffff,
    envMapIntensity: 1.15,
  },
  avocado: {
    angles: [0.22, 0.56, 0.12],
    scaleBoost: 1.22,
    clearcoat: 0.12,
    clearcoatRoughness: 0.42,
    sheen: 0.42,
    sheenColor: 0x99b86d,
    envMapIntensity: 1.04,
  },
  lychee: {
    angles: [0.22, 0.42, 0.05],
    scaleBoost: 1.16,
    clearcoat: 0.32,
    clearcoatRoughness: 0.26,
    sheen: 0.18,
    sheenColor: 0xf4c2be,
    envMapIntensity: 1.12,
  },
};

function upgradeToOrchardPhysicalMaterial(
  src: THREE.Material,
  spec: FruitLookSpec,
  anisotropy: number,
): THREE.Material {
  if (!(src instanceof THREE.MeshStandardMaterial)) return src;
  const maxAniso = Math.max(1, anisotropy);
  if (src.map) src.map.anisotropy = maxAniso;
  if (src.normalMap) src.normalMap.anisotropy = maxAniso;
  if (src.roughnessMap) src.roughnessMap.anisotropy = maxAniso;

  const phys = new THREE.MeshPhysicalMaterial({
    name: src.name,
    color: src.color.clone(),
    map: src.map,
    normalMap: src.normalMap,
    normalScale: src.normalScale.clone(),
    roughness: Math.max(0.18, Math.min(0.95, src.roughness)),
    roughnessMap: src.roughnessMap,
    metalness: src.metalness,
    metalnessMap: src.metalnessMap,
    aoMap: src.aoMap,
    aoMapIntensity: src.aoMapIntensity,
    emissive: src.emissive.clone(),
    emissiveIntensity: src.emissiveIntensity,
    clearcoat: spec.clearcoat,
    clearcoatRoughness: spec.clearcoatRoughness,
    sheen: spec.sheen,
    sheenColor: new THREE.Color(spec.sheenColor),
    sheenRoughness: 0.65,
    envMapIntensity: spec.envMapIntensity,
    side: src.side,
  });
  src.dispose();
  return phys;
}

let sharedPrototypesPromise: Promise<Record<FruitId, NormalizedPrototype>> | null = null;

function loadPrototypesOnce(anisotropy: number): Promise<Record<FruitId, NormalizedPrototype>> {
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
      const spec = FRUIT_LOOK[id];
      const [rx, ry, rz] = spec.angles;

      root.traverse((obj) => {
        if (!(obj instanceof THREE.Mesh)) return;
        obj.receiveShadow = true;
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map((m) =>
            upgradeToOrchardPhysicalMaterial(m, spec, anisotropy),
          );
        } else {
          obj.material = upgradeToOrchardPhysicalMaterial(obj.material, spec, anisotropy);
        }
      });

      const proto: NormalizedPrototype = {
        template: root,
        maxHalfExtent: maxDim / 2,
        center: center.clone(),
        baseRotX: rx,
        baseRotY: ry,
        baseRotZ: rz,
        scaleBoost: spec.scaleBoost,
      };
      return [id, proto] as const;
    }),
  ).then((entries) => Object.fromEntries(entries) as Record<FruitId, NormalizedPrototype>);

  sharedPrototypesPromise.catch(() => {
    sharedPrototypesPromise = null;
  });

  return sharedPrototypesPromise;
}

export async function loadFruitAssetBank(anisotropy = 8): Promise<FruitAssetBank> {
  const prototypes = await loadPrototypesOnce(anisotropy);
  const juiceColors: Record<FruitId, THREE.Color> = Object.fromEntries(
    FRUIT_IDS.map((id) => [id, new THREE.Color(FRUIT_META[id].color)]),
  ) as Record<FruitId, THREE.Color>;

  function buildFruitMesh(fruitId: FruitId, radius: number, castShadow: boolean): THREE.Group {
    const proto = prototypes[fruitId];
    const wrapper = new THREE.Group();
    const inner = proto.template.clone(true);

    // Lush showcase scale matched carefully to adjacent rack spacing for zero heavy clipping
    const targetScale = (radius * proto.scaleBoost) / proto.maxHalfExtent;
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
