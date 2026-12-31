"use client";

import * as THREE from "three";
import type { HandSkin } from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Stylized non-blocking 3D hand-flick & brass-tongs release rig pool.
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
  tealMat: THREE.Material,
  brassMat: THREE.Material,
): { root: THREE.Group; indexFinger: THREE.Object3D } {
  const root = new THREE.Group();

  // Sleek cuffed tabletop glove (pointing toward -X when on right side; mirrored on left)
  const palm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.38, 0.24), ivoryMat);
  palm.position.set(0.28, 0, 0);
  root.add(palm);

  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.24, 0.34, 16), tealMat);
  cuff.rotation.z = Math.PI / 2;
  cuff.position.set(0.66, 0, 0);
  root.add(cuff);

  const brassBand = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.028, 10, 20), brassMat);
  brassBand.rotation.y = Math.PI / 2;
  brassBand.position.set(0.51, 0, 0);
  root.add(brassBand);

  // Curled support fingers
  const curledGeo = new THREE.CapsuleGeometry(0.068, 0.14, 6, 10);
  [-0.1, 0.01].forEach((fy, idx) => {
    const f = new THREE.Mesh(curledGeo, ivoryMat);
    f.rotation.z = Math.PI * 0.42;
    f.position.set(-0.02, fy, idx === 0 ? -0.08 : 0.08);
    root.add(f);
  });

  // Thumb
  const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.16, 6, 10), ivoryMat);
  thumb.position.set(0.14, 0.24, 0.05);
  thumb.rotation.z = 0.55;
  root.add(thumb);

  // Articulated index finger pivoted at knuckle for snappy flick strike
  const indexPivot = new THREE.Group();
  indexPivot.position.set(0.06, -0.06, 0.01);
  const indexMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.32, 8, 12), ivoryMat);
  indexMesh.rotation.z = Math.PI / 2;
  indexMesh.position.set(-0.2, 0, 0);
  indexPivot.add(indexMesh);
  root.add(indexPivot);

  return { root, indexFinger: indexPivot };
}

function buildBrassTongsMesh(
  brassMat: THREE.Material,
  darkGripMat: THREE.Material,
): { root: THREE.Group; leftJaw: THREE.Object3D; rightJaw: THREE.Object3D } {
  const root = new THREE.Group();

  const handle = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.12, 0.12), darkGripMat);
  handle.position.set(0.55, 0, 0);
  root.add(handle);

  const rivet = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.16, 12), brassMat);
  rivet.rotation.x = Math.PI / 2;
  rivet.position.set(0.22, 0, 0);
  root.add(rivet);

  const leftJaw = new THREE.Group();
  leftJaw.position.set(0.22, 0.04, 0);
  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.08), brassMat);
  leftArm.position.set(-0.22, 0.06, 0);
  leftArm.rotation.z = -0.18;
  leftJaw.add(leftArm);
  root.add(leftJaw);

  const rightJaw = new THREE.Group();
  rightJaw.position.set(0.22, -0.04, 0);
  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.055, 0.08), brassMat);
  rightArm.position.set(-0.22, -0.06, 0);
  rightArm.rotation.z = 0.18;
  rightJaw.add(rightArm);
  root.add(rightJaw);

  return { root, leftJaw, rightJaw };
}

export function createHandRigPool(scene: THREE.Scene): HandRigPool {
  const ivoryMat = new THREE.MeshPhysicalMaterial({
    color: 0xf4f2ec,
    roughness: 0.34,
    metalness: 0.04,
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
  });
  const tealMat = new THREE.MeshStandardMaterial({
    color: 0x4dd0c4,
    roughness: 0.32,
    metalness: 0.25,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xf0a44d,
    roughness: 0.22,
    metalness: 0.85,
  });
  const darkGripMat = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    roughness: 0.72,
    metalness: 0.2,
  });

  const slots: RigSlot[] = [0, 1].map(() => {
    const glove = buildGloveHandMesh(ivoryMat, tealMat, brassMat);
    const tongs = buildBrassTongsMesh(brassMat, darkGripMat);
    glove.root.visible = false;
    tongs.root.visible = false;
    scene.add(glove.root, tongs.root);
    return {
      active: false,
      elapsed: 0,
      duration: 0.27,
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
    // Pick an idle slot; if both busy (very rapid tapping), fire older release immediately & reuse.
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
    slot.duration = 0.27;
    slot.released = false;
    slot.onRelease = onRelease;
    slot.target.set(x, y, 0.56);
    slot.side = x >= 0 ? 1 : -1;
    slot.skin = skin;

    slot.gloveRoot.visible = skin === "glove";
    slot.tongsRoot.visible = skin === "tongs";
    const activeObj = skin === "glove" ? slot.gloveRoot : slot.tongsRoot;
    activeObj.scale.set(slot.side, 1, 1);
    activeObj.position.set(x + slot.side * 1.9, y + 0.14, 0.65);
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

      if (t < 0.32) {
        // Fast ease-out swoop into contact
        const p = t / 0.32;
        const ease = 1 - Math.pow(1 - p, 3);
        activeObj.position.set(
          slot.target.x + slot.side * (1.9 - ease * 1.48),
          slot.target.y + 0.14 * (1 - ease),
          0.62,
        );
        activeObj.rotation.z = slot.side * (0.18 * (1 - ease));
        if (slot.skin === "glove") {
          slot.gloveIndexFinger.rotation.z = 0.34 * ease;
        } else {
          slot.tongsLeftJaw.rotation.z = 0.3 * ease;
          slot.tongsRightJaw.rotation.z = -0.3 * ease;
        }
      } else if (t < 0.52) {
        // Crisp snap flick / clamp release
        const p = (t - 0.32) / 0.2;
        activeObj.position.set(
          slot.target.x + slot.side * (0.42 - Math.sin(p * Math.PI) * 0.12),
          slot.target.y - p * 0.08,
          0.62,
        );
        activeObj.rotation.z = -slot.side * 0.22 * p;
        if (slot.skin === "glove") {
          slot.gloveIndexFinger.rotation.z = 0.34 - p * 0.92;
        } else {
          slot.tongsLeftJaw.rotation.z = 0.3 - p * 0.45;
          slot.tongsRightJaw.rotation.z = -0.3 + p * 0.45;
        }
      } else {
        // Playful retract out to side edge
        const p = (t - 0.52) / 0.48;
        const ease = p * p;
        activeObj.position.set(
          slot.target.x + slot.side * (0.42 + ease * 1.7),
          slot.target.y - 0.08 + ease * 0.26,
          0.62,
        );
        activeObj.rotation.z = slot.side * (-0.22 * (1 - ease));
      }

      if (t >= 1) {
        slot.active = false;
        slot.gloveRoot.visible = false;
        slot.tongsRoot.visible = false;
      }
    }
  }

  function dispose(): void {
    for (const slot of slots) {
      slot.gloveRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
      slot.tongsRoot.traverse((obj) => {
        if (obj instanceof THREE.Mesh) obj.geometry.dispose();
      });
    }
    ivoryMat.dispose();
    tealMat.dispose();
    brassMat.dispose();
    darkGripMat.dispose();
  }

  return { trigger, update, dispose };
}
