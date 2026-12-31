"use client";

import * as THREE from "three";
import { FRUIT_META, type FruitId } from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Procedural Midnight Tabletop Orchard fruit assets (0 KB external GLB/texture downloads).
 * Uses LatheGeometry sculpted silhouettes + CanvasTexture PBR maps (`SRGBColorSpace` for albedo,
 * default linear space for bump/scalar maps) + shared geometries/materials for low draw cost.
 */

export interface FruitAssetBank {
  buildFruitMesh: (fruitId: FruitId, radius: number, castShadow: boolean) => THREE.Group;
  getJuiceColor: (fruitId: FruitId) => THREE.Color;
  dispose: () => void;
}

function makeRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function makeCanvasTexture(
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
  isColor: boolean,
  size = 128,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) draw(ctx, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (isColor) {
    tex.colorSpace = THREE.SRGBColorSpace;
  }
  return tex;
}

export function createFruitAssetBank(): FruitAssetBank {
  const textures: THREE.Texture[] = [];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const trackTex = (t: THREE.CanvasTexture) => {
    textures.push(t);
    return t;
  };
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // --- Shared procedural PBR textures ---
  const citrusBump = trackTex(
    makeCanvasTexture((ctx, s) => {
      const rand = makeRand(1103);
      ctx.fillStyle = "#808080";
      ctx.fillRect(0, 0, s, s);
      for (let i = 0; i < 240; i += 1) {
        const x = rand() * s;
        const y = rand() * s;
        ctx.fillStyle = rand() > 0.5 ? "#5a5a5a" : "#9c9c9c";
        ctx.beginPath();
        ctx.arc(x, y, 1.8 + rand() * 1.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }, false),
  );

  const strawberryColor = trackTex(
    makeCanvasTexture((ctx, s) => {
      const grad = ctx.createLinearGradient(0, 0, 0, s);
      grad.addColorStop(0, "#f26b7a");
      grad.addColorStop(0.55, "#e04055");
      grad.addColorStop(1, "#a82334");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#ffe082";
      for (let r = 0; r < 6; r += 1) {
        for (let c = 0; c < 8; c += 1) {
          const x = ((c + (r % 2) * 0.5) / 8) * s;
          const y = ((r + 0.5) / 6) * s;
          ctx.beginPath();
          ctx.ellipse(x, y, 1.8, 3.2, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }, true),
  );

  const melonColor = trackTex(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = "#48b874";
      ctx.fillRect(0, 0, s, s);
      ctx.fillStyle = "#1d5d38";
      for (let i = 0; i < 8; i += 1) {
        const x = (i / 8) * s;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        for (let y = 0; y <= s; y += 16) {
          ctx.lineTo(x + Math.sin(y * 0.08 + i) * 3.5, y);
        }
        for (let y = s; y >= 0; y -= 16) {
          ctx.lineTo(x + 8 + Math.sin(y * 0.08 + i) * 3.5, y);
        }
        ctx.closePath();
        ctx.fill();
      }
    }, true),
  );

  const kiwiColor = trackTex(
    makeCanvasTexture((ctx, s) => {
      ctx.fillStyle = "#8d6846";
      ctx.fillRect(0, 0, s, s);
      // Equatorial cut-accent band for instant silhouette/colorblind readability
      ctx.fillStyle = "#76d652";
      ctx.fillRect(0, s * 0.42, s, s * 0.16);
      ctx.fillStyle = "#dff7cc";
      ctx.fillRect(0, s * 0.47, s, s * 0.06);
      ctx.fillStyle = "#1b2416";
      for (let i = 0; i < 14; i += 1) {
        const x = ((i + 0.5) / 14) * s;
        ctx.beginPath();
        ctx.arc(x, s * 0.44, 1.8, 0, Math.PI * 2);
        ctx.arc(x, s * 0.56, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }, true),
  );

  // --- Sculpted shared LatheGeometries (unit radius ~1.0) ---
  const berryGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -1.04),
        new THREE.Vector2(0.42, -0.78),
        new THREE.Vector2(0.76, -0.25),
        new THREE.Vector2(0.95, 0.35),
        new THREE.Vector2(0.84, 0.78),
        new THREE.Vector2(0.45, 0.94),
        new THREE.Vector2(0.01, 0.88),
      ],
      20,
    ),
  );

  const appleGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -0.76),
        new THREE.Vector2(0.55, -0.92),
        new THREE.Vector2(0.94, -0.52),
        new THREE.Vector2(1.0, 0.15),
        new THREE.Vector2(0.88, 0.72),
        new THREE.Vector2(0.46, 0.9),
        new THREE.Vector2(0.01, 0.62),
      ],
      22,
    ),
  );

  const lemonGeo = trackGeo(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -1.16),
        new THREE.Vector2(0.28, -0.92),
        new THREE.Vector2(0.78, -0.45),
        new THREE.Vector2(0.9, 0.0),
        new THREE.Vector2(0.78, 0.45),
        new THREE.Vector2(0.28, 0.92),
        new THREE.Vector2(0.01, 1.16),
      ],
      20,
    ),
  );

  const oblateSphereGeo = trackGeo(new THREE.SphereGeometry(0.98, 22, 16));
  const stemGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.08, 0.42, 8));
  const leafGeo = trackGeo(
    new THREE.ExtrudeGeometry(
      (() => {
        const s = new THREE.Shape();
        s.moveTo(0, 0);
        s.quadraticCurveTo(0.22, 0.16, 0.48, 0.02);
        s.quadraticCurveTo(0.22, -0.14, 0, 0);
        return s;
      })(),
      { depth: 0.04, bevelEnabled: false },
    ),
  );
  const calyxGeo = trackGeo(new THREE.ConeGeometry(0.58, 0.22, 5));

  // --- Shared PBR materials ---
  const stemMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x4b3320, roughness: 0.82, metalness: 0.04 }),
  );
  const leafMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x44a369, roughness: 0.48, metalness: 0.04 }),
  );

  const bodyMats: Record<FruitId, THREE.MeshPhysicalMaterial> = {
    strawberry: trackMat(
      new THREE.MeshPhysicalMaterial({
        map: strawberryColor,
        bumpMap: citrusBump,
        bumpScale: 0.035,
        roughness: 0.26,
        metalness: 0.02,
        clearcoat: 0.72,
        clearcoatRoughness: 0.16,
      }),
    ),
    orange: trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf49438,
        bumpMap: citrusBump,
        bumpScale: 0.045,
        roughness: 0.34,
        metalness: 0.02,
        clearcoat: 0.65,
        clearcoatRoughness: 0.22,
      }),
    ),
    apple: trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xd13c4e,
        roughness: 0.22,
        metalness: 0.04,
        clearcoat: 0.88,
        clearcoatRoughness: 0.12,
      }),
    ),
    lemon: trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf4cf3f,
        bumpMap: citrusBump,
        bumpScale: 0.035,
        roughness: 0.32,
        metalness: 0.02,
        clearcoat: 0.58,
        clearcoatRoughness: 0.2,
      }),
    ),
    plum: trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0x7b52c4,
        roughness: 0.44,
        metalness: 0.04,
        sheen: 0.65,
        sheenColor: new THREE.Color(0xd2baf5),
        sheenRoughness: 0.55,
      }),
    ),
    kiwi: trackMat(
      new THREE.MeshPhysicalMaterial({
        map: kiwiColor,
        bumpMap: citrusBump,
        bumpScale: 0.055,
        roughness: 0.82,
        metalness: 0.02,
        clearcoat: 0.12,
      }),
    ),
    melon: trackMat(
      new THREE.MeshPhysicalMaterial({
        map: melonColor,
        roughness: 0.28,
        metalness: 0.02,
        clearcoat: 0.72,
        clearcoatRoughness: 0.16,
      }),
    ),
    peach: trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xf28b72,
        roughness: 0.54,
        metalness: 0.02,
        sheen: 0.82,
        sheenColor: new THREE.Color(0xffdfd2),
        sheenRoughness: 0.6,
      }),
    ),
  };

  const juiceColors: Record<FruitId, THREE.Color> = Object.fromEntries(
    (Object.keys(FRUIT_META) as FruitId[]).map((id) => [id, new THREE.Color(FRUIT_META[id].color)]),
  ) as Record<FruitId, THREE.Color>;

  function buildFruitMesh(fruitId: FruitId, radius: number, castShadow: boolean): THREE.Group {
    const group = new THREE.Group();
    const s = radius * 0.96;

    const geo =
      fruitId === "strawberry"
        ? berryGeo
        : fruitId === "apple" || fruitId === "peach"
          ? appleGeo
          : fruitId === "lemon"
            ? lemonGeo
            : oblateSphereGeo;

    const body = new THREE.Mesh(geo, bodyMats[fruitId]);
    body.castShadow = castShadow;
    body.receiveShadow = true;

    if (fruitId === "orange") {
      body.scale.set(s, s * 0.92, s);
    } else if (fruitId === "plum") {
      body.scale.set(s * 0.88, s * 1.04, s * 0.88);
    } else if (fruitId === "lemon") {
      body.scale.set(s * 0.82, s * 0.92, s * 0.82);
      body.rotation.z = Math.PI * 0.22;
    } else if (fruitId === "kiwi") {
      body.scale.set(s * 0.9, s * 1.02, s * 0.9);
      body.rotation.z = 0.25;
    } else {
      body.scale.setScalar(s);
    }
    group.add(body);

    // Silhouette-defining crown / stem / leaf accents
    if (fruitId === "strawberry") {
      const calyx = new THREE.Mesh(calyxGeo, leafMat);
      calyx.position.y = s * 0.84;
      calyx.rotation.x = Math.PI;
      calyx.scale.setScalar(s * 0.95);
      group.add(calyx);
    } else if (fruitId === "apple" || fruitId === "peach" || fruitId === "orange" || fruitId === "plum" || fruitId === "melon") {
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.set(0, s * 0.84, 0);
      stem.rotation.z = -0.18;
      stem.scale.setScalar(s);
      group.add(stem);

      if (fruitId !== "melon") {
        const leaf = new THREE.Mesh(leafGeo, leafMat);
        leaf.position.set(s * 0.04, s * 0.9, 0);
        leaf.rotation.set(-0.2, 0.25, 0.42);
        leaf.scale.setScalar(s * 1.15);
        group.add(leaf);
      }
    }

    return group;
  }

  return {
    buildFruitMesh,
    getJuiceColor: (id) => juiceColors[id],
    dispose: () => {
      textures.forEach((t) => t.dispose());
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
