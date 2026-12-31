"use client";

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { HandSkin } from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Smooth sculpted 3D porcelain Glove Flick & vintage curved Brass Tongs release rig pool.
 * - 2 pooled rigs so rapid multi-taps never block or wait for an ongoing swoop.
 * - Enters strictly from the nearest side edge so the center glass pit stays readable.
 * - Triggers the release callback right at contact (`t = 0.085s`) for crisp zero-lag feel.
 */

interface RigSlot {
  active: boolean;
  elapsed: number;
  duration: number;
  released: boolean;
  onRelease: (() => void) | null;
  target: THREE.Vector3;
  side: 1 | -1;
  skin: HandSkin;
  gloveRoot: THREE.Group;
  gloveIndexFinger: THREE.Object3D;
  tongsRoot: THREE.Group;
  tongsLeftJaw: THREE.Object3D;
  tongsRightJaw: THREE.Object3D;
}

export interface HandRigPool {
  trigger: (x: number, y: number, skin: HandSkin, onRelease: () => void) => void;
  update: (deltaSec: number) => void;
  dispose: () => void;
}

function buildGloveHandMesh(
  ivoryMat: THREE.Material,
  cuffMat: THREE.Material,
  brassMat: THREE.Material,
  enableShadows: boolean,
): { root: THREE.Group; indexFinger: THREE.Object3D } {
  const root = new THREE.Group();

  // Smooth sculpted porcelain-ivory palm (zero sharp cube edges)
  const palm = new THREE.Mesh(new RoundedBoxGeometry(0.46, 0.37, 0.22, 4, 0.09), ivoryMat);
  palm.position.set(0.28, 0, 0);
  palm.castShadow = enableShadows;
  root.add(palm);

  // Soft wrist taper into sage-teal suede cuff
  const wrist = new THREE.Mesh(new THREE.CylinderGeometry(0.165, 0.195, 0.22, 18), ivoryMat);
  wrist.rotation.z = Math.PI / 2;
  wrist.position.set(0.47, 0, 0);
  root.add(wrist);

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.185, 0.23, 0.36, 20), cuffMat);
  cuff.rotation.z = Math.PI / 2;
  cuff.position.set(0.69, 0, 0);
  cuff.castShadow = enableShadows;
  root.add(cuff);

  // Stitched antique brass clasp band + decorative rivet button
  const brassBand = new THREE.Mesh(new THREE.TorusGeometry(0.192, 0.025, 12, 24), brassMat);
  brassBand.rotation.y = Math.PI / 2;
  brassBand.position.set(0.52, 0, 0);
  root.add(brassBand);

  const claspButton = new THREE.Mesh(new THREE.SphereGeometry(0.044, 12, 10), brassMat);
  claspButton.scale.set(0.85, 0.85, 0.45);
  claspButton.position.set(0.52, -0.02, 0.195);
  root.add(claspButton);

  // Rounded knuckle beads
  const knuckleGeo = new THREE.SphereGeometry(0.068, 12, 10);
  [-0.1, -0.02, 0.07].forEach((ky, idx) => {
    const k = new THREE.Mesh(knuckleGeo, ivoryMat);
    k.position.set(0.07, ky, idx === 0 ? -0.06 : idx === 1 ? 0.04 : 0.01);
    root.add(k);
  });

  // Curled support fingers (middle/ring/pinky)
  const curledGeo = new THREE.CapsuleGeometry(0.062, 0.16, 8, 12);
  [
    { y: -0.11, z: -0.055, r: 0.42 },
    { y: -0.01, z: 0.06, r: 0.48 },
    { y: 0.08, z: -0.065, r: 0.5 },
  ].forEach((cfg) => {
    const f = new THREE.Mesh(curledGeo, ivoryMat);
    f.rotation.z = Math.PI * cfg.r;
    f.position.set(-0.02, cfg.y, cfg.z);
    f.castShadow = enableShadows;
    root.add(f);
  });

  // Smooth tapered thumb
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.17, 8, 12), ivoryMat);
  thumb.position.set(0.16, 0.22, 0.06);
  thumb.rotation.z = 0.6;
  thumb.castShadow = enableShadows;
  root.add(thumb);

  // Articulated index finger pivoted at knuckle for snappy flick strike
  const indexPivot = new THREE.Group();
  indexPivot.position.set(0.06, -0.06, 0.02);
  const indexProx = new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.26, 8, 14), ivoryMat);
  indexProx.rotation.z = Math.PI / 2;
  indexProx.position.set(-0.16, 0, 0);
  indexProx.castShadow = enableShadows;
  indexPivot.add(indexProx);

  const indexTip = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 10), ivoryMat);
  indexTip.position.set(-0.31, 0.01, 0);
  indexPivot.add(indexTip);
  root.add(indexPivot);

  return { root, indexFinger: indexPivot };
}

function buildBrassTongsMesh(
  brassMat: THREE.Material,
  walnutMat: THREE.Material,
  enableShadows: boolean,
): { root: THREE.Group; leftJaw: THREE.Object3D; rightJaw: THREE.Object3D } {
  const root = new THREE.Group();

  // Rear turned walnut handles flanking a brass spine
  const handleSpine = new THREE.Mesh(new RoundedBoxGeometry(0.76, 0.11, 0.09, 3, 0.035), brassMat);
  handleSpine.position.set(0.58, 0, 0);
  handleSpine.castShadow = enableShadows;
  root.add(handleSpine);

  const inlayTop = new THREE.Mesh(new RoundedBoxGeometry(0.54, 0.052, 0.12, 2, 0.02), walnutMat);
  inlayTop.position.set(0.62, 0.038, 0);
  root.add(inlayTop);

  const inlayBot = new THREE.Mesh(new RoundedBoxGeometry(0.54, 0.052, 0.12, 2, 0.02), walnutMat);
  inlayBot.position.set(0.62, -0.038, 0);
  root.add(inlayBot);

  // Turned brass hinge rivet
  const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.088, 0.088, 0.15, 20), brassMat);
  rivet.rotation.x = Math.PI / 2;
  rivet.position.set(0.22, 0, 0);
  root.add(rivet);

  const rivetCap = new THREE.Mesh(new THREE.SphereGeometry(0.056, 12, 10), walnutMat);
  rivetCap.scale.set(1, 1, 0.45);
  rivetCap.position.set(0.22, 0, 0.08);
  root.add(rivetCap);

  const buildJaw = (dir: 1 | -1) => {
    const pivot = new THREE.Group();
    pivot.position.set(0.22, dir * 0.035, 0);

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(-0.18, dir * 0.085, 0),
      new THREE.Vector3(-0.36, dir * 0.095, 0),
      new THREE.Vector3(-0.48, dir * 0.025, 0),
    ]);
    const arm = new THREE.Mesh(new THREE.TubeGeometry(curve, 18, 0.028, 10, false), brassMat);
    arm.castShadow = enableShadows;
    pivot.add(arm);

    // Scalloped vintage kitchen-tong grip pad
    const pad = new THREE.Mesh(new THREE.SphereGeometry(0.068, 14, 12), brassMat);
    pad.scale.set(1.2, 0.46, 0.92);
    pad.position.set(-0.5, dir * 0.015, 0);
    pad.rotation.z = dir * -0.22;
    pivot.add(pad);

    return pivot;
  };

  const leftJaw = buildJaw(1);
  const rightJaw = buildJaw(-1);
  root.add(leftJaw, rightJaw);

  return { root, leftJaw, rightJaw };
}

export function createHandRigPool(scene: THREE.Scene, enableShadows = false): HandRigPool {
  const ivoryMat = new THREE.MeshPhysicalMaterial({
    color: 0xf7f3ea,
    roughness: 0.28,
    metalness: 0.03,
    clearcoat: 0.54,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.05,
  });
  const cuffMat = new THREE.MeshPhysicalMaterial({
    color: 0x3b8f82,
    roughness: 0.62,
    metalness: 0.05,
    sheen: 0.45,
    sheenColor: new THREE.Color(0x9ee0d2),
    sheenRoughness: 0.7,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xe8b256,
    roughness: 0.22,
    metalness: 0.88,
    emissive: 0x361e04,
    emissiveIntensity: 0.12,
  });
  const walnutMat = new THREE.MeshStandardMaterial({
    color: 0x4b311d,
    roughness: 0.52,
    metalness: 0.08,
  });

  const slots: RigSlot[] = [0, 1].map(() => {
    const glove = buildGloveHandMesh(ivoryMat, cuffMat, brassMat, enableShadows);
    const tongs = buildBrassTongsMesh(brassMat, walnutMat, enableShadows);
    glove.root.visible = false;
    tongs.root.visible = false;
    scene.add(glove.root, tongs.root);
    return {
      active: false,
      elapsed: 0,
      duration: 0.28,
      released: false,
      onRelease: null,
      target: new THREE.Vector3(),
      side: 1,
      skin: "glove",
      gloveRoot: glove.root,
      gloveIndexFinger: glove.indexFinger,
      tongsRoot: tongs.root,
      tongsLeftJaw: tongs.leftJaw,
      tongsRightJaw: tongs.rightJaw,
    };
  });

  let roundRobin = 0;

  function trigger(x: number, y: number, skin: HandSkin, onRelease: () => void): void {
    let slot = slots.find((s) => !s.active);
    if (!slot) {
      slot = slots[roundRobin % slots.length]!;
      roundRobin += 1;
      if (slot.onRelease && !slot.released) {
        slot.released = true;
        slot.onRelease();
      }
    }

    slot.active = true;
    slot.elapsed = 0;
    slot.duration = 0.28;
    slot.released = false;
    slot.onRelease = onRelease;
    slot.target.set(x, y, 0.64);
    slot.side = x >= 0 ? 1 : -1;
    slot.skin = skin;

    slot.gloveRoot.visible = skin === "glove";
    slot.tongsRoot.visible = skin === "tongs";
    const activeObj = skin === "glove" ? slot.gloveRoot : slot.tongsRoot;
    activeObj.scale.set(slot.side * 1.06, 1.06, 1.06);
    activeObj.position.set(x + slot.side * 1.95, y + 0.14, 0.72);
  }

  function update(deltaSec: number): void {
    for (const slot of slots) {
      if (!slot.active) continue;
      slot.elapsed += deltaSec;

      if (!slot.released && slot.elapsed >= 0.085) {
        slot.released = true;
        const cb = slot.onRelease;
        slot.onRelease = null;
        cb?.();
      }

      const activeObj = slot.skin === "glove" ? slot.gloveRoot : slot.tongsRoot;
      const t = Math.min(1, slot.elapsed / slot.duration);

      if (t < 0.3) {
        const p = t / 0.3;
        const ease = 1 - Math.pow(1 - p, 3);
        activeObj.position.set(
          slot.target.x + slot.side * (1.95 - ease * 1.5),
          slot.target.y + 0.14 * (1 - ease),
          0.66,
        );
        activeObj.rotation.z = slot.side * (0.2 * (1 - ease));
        if (slot.skin === "glove") {
          slot.gloveIndexFinger.rotation.z = 0.38 * ease;
        } else {
          slot.tongsLeftJaw.rotation.z = 0.34 * ease;
          slot.tongsRightJaw.rotation.z = -0.34 * ease;
        }
      } else if (t < 0.54) {
        const p = (t - 0.3) / 0.24;
        activeObj.position.set(
          slot.target.x + slot.side * (0.45 - Math.sin(p * Math.PI) * 0.14),
          slot.target.y - p * 0.09,
          0.66,
        );
        activeObj.rotation.z = -slot.side * 0.24 * p;
        if (slot.skin === "glove") {
          slot.gloveIndexFinger.rotation.z = 0.38 - p * 0.98;
        } else {
          slot.tongsLeftJaw.rotation.z = 0.34 - p * 0.5;
          slot.tongsRightJaw.rotation.z = -0.34 + p * 0.5;
        }
      } else {
        const p = (t - 0.54) / 0.46;
        const ease = p * p;
        activeObj.position.set(
          slot.target.x + slot.side * (0.45 + ease * 1.8),
          slot.target.y - 0.09 + ease * 0.28,
          0.66,
        );
        activeObj.rotation.z = slot.side * (-0.24 * (1 - ease));
      }

      if (t >= 1) {
        slot.active = false;
        slot.gloveRoot.visible = false;
        slot.tongsRoot.visible = false;
      }
    }
  }

  function dispose(): void {
    const geos = new Set<THREE.BufferGeometry>();
    for (const slot of slots) {
      slot.gloveRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) geos.add(obj.geometry);
      });
      slot.tongsRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) geos.add(obj.geometry);
      });
    }
    geos.forEach((g) => g.dispose());
    ivoryMat.dispose();
    cuffMat.dispose();
    brassMat.dispose();
    walnutMat.dispose();
  }

  return { trigger, update, dispose };
}
