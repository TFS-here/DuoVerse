"use client";

import * as THREE from "three";
import type { TabletopMaterialSet } from "@/lib/3d/materials";

/** Creates a diagonal corner-to-corner X piece matching DuoVerse's teal ceramic aesthetic. */
export function buildXPiece(
  material: THREE.Material,
  size = 0.88,
  height = 0.14,
  thickness = 0.18,
  castShadow = true,
): THREE.Group {
  const group = new THREE.Group();
  const barGeo = new THREE.BoxGeometry(size, height, thickness);
  const a = new THREE.Mesh(barGeo, material);
  a.rotation.y = Math.PI / 4;
  a.castShadow = castShadow;
  a.receiveShadow = true;
  const b = new THREE.Mesh(barGeo, material);
  b.rotation.y = -Math.PI / 4;
  b.castShadow = castShadow;
  b.receiveShadow = true;
  group.add(a, b);
  return group;
}

/** Creates a machined O ring piece. */
export function buildOPiece(
  material: THREE.Material,
  radius = 0.31,
  tube = 0.1,
  castShadow = true,
): THREE.Mesh {
  const geo = new THREE.TorusGeometry(radius, tube, 18, 42);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = Math.PI / 2;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = true;
  return mesh;
}

/** Builds a small decorative Four in a Row rack for the Landing diorama & previews. */
export function buildFourRackMesh(
  mats: TabletopMaterialSet,
  opts?: { cols?: number; rows?: number; castShadow?: boolean },
): THREE.Group {
  const cols = opts?.cols ?? 5;
  const rows = opts?.rows ?? 4;
  const castShadow = opts?.castShadow ?? true;
  const group = new THREE.Group();

  const pitch = 0.44;
  const width = cols * pitch + 0.34;
  const height = rows * pitch + 0.3;

  // Main slate frame
  const frameGeo = new THREE.BoxGeometry(width, height, 0.22);
  const frame = new THREE.Mesh(frameGeo, mats.slate);
  frame.position.y = height / 2 + 0.08;
  frame.castShadow = castShadow;
  frame.receiveShadow = true;
  frame.matrixAutoUpdate = false;
  frame.updateMatrix();
  group.add(frame);

  // Dark walnut pedestal base
  const baseGeo = new THREE.BoxGeometry(width + 0.32, 0.16, 0.56);
  const base = new THREE.Mesh(baseGeo, mats.walnut);
  base.position.y = 0.08;
  base.castShadow = castShadow;
  base.receiveShadow = true;
  base.matrixAutoUpdate = false;
  base.updateMatrix();
  group.add(base);

  // Sample slots as instanced dark wells
  const wellGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.24, 20);
  wellGeo.rotateX(Math.PI / 2);
  const wells = new THREE.InstancedMesh(wellGeo, mats.groove, cols * rows);
  const dummy = new THREE.Object3D();
  let wi = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      dummy.position.set(
        (c - (cols - 1) / 2) * pitch,
        0.38 + r * pitch,
        0,
      );
      dummy.updateMatrix();
      wells.setMatrixAt(wi++, dummy.matrix);
    }
  }
  wells.instanceMatrix.needsUpdate = true;
  wells.matrixAutoUpdate = false;
  wells.updateMatrix();
  group.add(wells);

  // Decorative teal/brass sample discs protruding cleanly from the frame
  const discGeo = new THREE.CylinderGeometry(0.145, 0.145, 0.26, 22);
  discGeo.rotateX(Math.PI / 2);
  const samplePattern: Array<[number, number, 1 | 2]> = [
    [0, 0, 2],
    [1, 0, 1],
    [2, 0, 2],
    [3, 0, 1],
    [1, 1, 2],
    [2, 1, 1],
    [2, 2, 2],
  ];
  for (const [c, r, seat] of samplePattern) {
    if (c >= cols || r >= rows) continue;
    const disc = new THREE.Mesh(discGeo, seat === 1 ? mats.tealCeramic : mats.brass);
    disc.position.set((c - (cols - 1) / 2) * pitch, 0.38 + r * pitch, 0.005);
    disc.castShadow = castShadow;
    disc.matrixAutoUpdate = false;
    disc.updateMatrix();
    group.add(disc);
  }

  return group;
}

/** Builds a thick matte card with dark brass back and ivory face. */
export function buildTabletopCard(
  mats: TabletopMaterialSet,
  faceUp = false,
  castShadow = true,
): THREE.Group {
  const card = new THREE.Group();
  const w = 0.78;
  const h = 0.045;
  const d = 1.08;

  const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats.ivoryCard);
  body.castShadow = castShadow;
  body.receiveShadow = true;
  card.add(body);

  // Dark slate back overlay
  const back = new THREE.Mesh(new THREE.BoxGeometry(w - 0.04, 0.012, d - 0.04), mats.slate);
  back.position.y = faceUp ? -h / 2 - 0.004 : h / 2 + 0.004;
  card.add(back);

  // Interlocking brass ring accent on the back
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 10, 24), mats.brass);
  ring.rotation.x = Math.PI / 2;
  ring.position.set(-0.06, faceUp ? -h / 2 - 0.012 : h / 2 + 0.012, 0);
  card.add(ring);

  const ring2 = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.018, 10, 24), mats.tealCeramic);
  ring2.rotation.x = Math.PI / 2;
  ring2.position.set(0.06, faceUp ? -h / 2 - 0.012 : h / 2 + 0.012, 0);
  card.add(ring2);

  // Embossed teal diamond crest on face side
  const crest = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.018, 0.24), mats.tealCeramic);
  crest.rotation.y = Math.PI / 4;
  crest.position.y = faceUp ? h / 2 + 0.008 : -h / 2 - 0.008;
  card.add(crest);

  return card;
}
