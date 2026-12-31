"use client";

import * as THREE from "three";
import {
  FRUIT_IDS,
  FRUIT_META,
  type FruitId,
} from "../../../packages/game-engines/src/fruit-drop.ts";

/**
 * Adorable stylized glossy 3D fruit library ("Orchard Cuties"):
 * - Peach, Dragon Fruit, Strawberry, Orange, Blueberry, Mango, Watermelon, Pineapple.
 * - Built procedurally with `LatheGeometry`, curved bracts, `TubeGeometry` stems,
 *   sRGB `CanvasTexture` gradients/seeds/stripes/diamonds + linear bump maps,
 *   `MeshPhysicalMaterial` clearcoat/sheen, and charming bead-eye kawaii faces!
 * - Zero network download, instant load, crisp locked 60fps.
 */

export interface CuteFruitBank {
  buildFruitMesh: (fruitId: FruitId, radius: number, castShadow: boolean) => THREE.Group;
  getJuiceColor: (fruitId: FruitId) => THREE.Color;
  dispose: () => void;
}

interface TexturePair {
  map: THREE.CanvasTexture;
  bump?: THREE.CanvasTexture;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!];
}

function finishColorTex(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function finishBumpTex(canvas: HTMLCanvasElement): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  return tex;
}

function makePeachTexture(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#ff5c7c");
  g.addColorStop(0.45, "#ff8b78");
  g.addColorStop(0.82, "#ffb98e");
  g.addColorStop(1, "#ff997a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  // Warm rosy blush glow so peach pops vividly against golden oak slats
  const rg = ctx.createRadialGradient(256, 128, 12, 256, 128, 122);
  rg.addColorStop(0, "rgba(255,68,108,0.58)");
  rg.addColorStop(1, "rgba(255,138,118,0)");
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 512, 256);
  // Soft peach dimple crease seam
  ctx.strokeStyle = "rgba(204,58,92,0.28)";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(256, 0);
  ctx.lineTo(256, 256);
  ctx.stroke();
  return { map: finishColorTex(c) };
}

function makeDragonTexture(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#d8226f");
  g.addColorStop(0.5, "#ef418f");
  g.addColorStop(1, "#c81d68");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  // Subtle lime-white tropical speckles
  ctx.fillStyle = "rgba(255,218,236,0.34)";
  for (let i = 0; i < 90; i += 1) {
    const x = ((i * 67) % 512);
    const y = ((i * 43) % 256);
    ctx.beginPath();
    ctx.ellipse(x, y, 4.5, 2.2, 0.25, 0, Math.PI * 2);
    ctx.fill();
  }
  return { map: finishColorTex(c) };
}

function makeStrawberryTextures(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const [b, bctx] = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#d9203a");
  g.addColorStop(0.55, "#ee344c");
  g.addColorStop(1, "#ff6b66");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  bctx.fillStyle = "#b0b0b0";
  bctx.fillRect(0, 0, 512, 256);

  // Cute golden seed grid
  for (let row = 1; row < 6; row += 1) {
    const y = row * 40;
    const cols = 10;
    const offset = row % 2 === 0 ? 25 : 0;
    for (let col = 0; col < cols; col += 1) {
      const x = (col * 51 + offset) % 512;
      ctx.fillStyle = "#ffd966";
      ctx.beginPath();
      ctx.ellipse(x, y, 4.2, 7.2, 0, 0, Math.PI * 2);
      ctx.fill();

      bctx.fillStyle = "#4a4a4a";
      bctx.beginPath();
      bctx.ellipse(x, y, 6.5, 9.5, 0, 0, Math.PI * 2);
      bctx.fill();
    }
  }
  return { map: finishColorTex(c), bump: finishBumpTex(b) };
}

function makeOrangeTextures(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const [b, bctx] = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#ff7b14");
  g.addColorStop(0.5, "#ff9724");
  g.addColorStop(1, "#ffb038");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  bctx.fillStyle = "#989898";
  bctx.fillRect(0, 0, 512, 256);

  for (let i = 0; i < 420; i += 1) {
    const x = (i * 89 + (i % 7) * 19) % 512;
    const y = (i * 53 + (i % 5) * 11) % 256;
    ctx.fillStyle = i % 2 === 0 ? "rgba(255,214,120,0.22)" : "rgba(218,98,10,0.18)";
    ctx.beginPath();
    ctx.arc(x, y, 3.2, 0, Math.PI * 2);
    ctx.fill();
    bctx.fillStyle = "#626262";
    bctx.beginPath();
    bctx.arc(x, y, 3.2, 0, Math.PI * 2);
    bctx.fill();
  }
  return { map: finishColorTex(c), bump: finishBumpTex(b) };
}

function makeBlueberryTexture(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#414fc9");
  g.addColorStop(0.5, "#5a6ef5");
  g.addColorStop(1, "#7c8fff");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  // Soft powdery berry bloom
  const rg = ctx.createRadialGradient(256, 96, 15, 256, 110, 150);
  rg.addColorStop(0, "rgba(195,214,255,0.48)");
  rg.addColorStop(1, "rgba(120,140,255,0)");
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, 512, 256);
  return { map: finishColorTex(c) };
}

function makeMangoTexture(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const g = ctx.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, "#ff5c4d");
  g.addColorStop(0.32, "#ff8b3d");
  g.addColorStop(0.72, "#ffc432");
  g.addColorStop(1, "#ffd84d");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = "rgba(255,244,190,0.32)";
  for (let i = 0; i < 60; i += 1) {
    ctx.beginPath();
    ctx.arc((i * 73) % 512, (i * 41) % 256, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  return { map: finishColorTex(c) };
}

function makeWatermelonTexture(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  ctx.fillStyle = "#36b554";
  ctx.fillRect(0, 0, 512, 256);
  // Playful wavy dark emerald stripes
  ctx.strokeStyle = "#195c2b";
  ctx.lineWidth = 22;
  ctx.lineCap = "round";
  for (let s = 0; s < 8; s += 1) {
    const bx = s * 64 + 28;
    ctx.beginPath();
    for (let y = 0; y <= 256; y += 16) {
      const x = bx + Math.sin(y * 0.06 + s) * 11;
      if (y === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  return { map: finishColorTex(c) };
}

function makePineappleTextures(): TexturePair {
  const [c, ctx] = makeCanvas(512, 256);
  const [b, bctx] = makeCanvas(512, 256);
  ctx.fillStyle = "#f7be2e";
  ctx.fillRect(0, 0, 512, 256);
  bctx.fillStyle = "#707070";
  bctx.fillRect(0, 0, 512, 256);

  const step = 36;
  ctx.strokeStyle = "#cc7b10";
  ctx.lineWidth = 5;
  bctx.strokeStyle = "#202020";
  bctx.lineWidth = 6;
  for (let x = -256; x < 768; x += step) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + 256, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x + 256, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();

    bctx.beginPath();
    bctx.moveTo(x, 0);
    bctx.lineTo(x + 256, 256);
    bctx.stroke();
    bctx.beginPath();
    bctx.moveTo(x + 256, 0);
    bctx.lineTo(x, 256);
    bctx.stroke();
  }
  // Golden center diamond dot
  ctx.fillStyle = "#ffe88a";
  for (let y = 18; y < 256; y += 36) {
    for (let x = 18; x < 512; x += 36) {
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  return { map: finishColorTex(c), bump: finishBumpTex(b) };
}

function makeLeafGeo(): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(0.11, 0.08, 0.16, 0.24);
  shape.quadraticCurveTo(0.02, 0.2, 0, 0);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: 0.025,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.01,
    bevelSegments: 2,
  });
  geo.center();
  return geo;
}

export function createCuteFruitAssetBank(): CuteFruitBank {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // Shared kawaii face geometries & materials
  const eyeGeo = track(new THREE.SphereGeometry(0.042, 12, 10));
  const glintGeo = track(new THREE.SphereGeometry(0.016, 8, 6));
  const blushGeo = track(new THREE.SphereGeometry(0.046, 10, 8));
  blushGeo.scale(1.4, 0.72, 0.35);
  const smileGeo = track(new THREE.TorusGeometry(0.046, 0.012, 8, 16, Math.PI));

  const eyeMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x241712,
      roughness: 0.08,
      metalness: 0.05,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
    }),
  );
  const glintMat = track(new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const blushMat = track(
    new THREE.MeshBasicMaterial({
      color: 0xff6b8b,
      transparent: true,
      opacity: 0.48,
      depthWrite: false,
    }),
  );
  const stemMat = track(
    new THREE.MeshStandardMaterial({ color: 0x6b4423, roughness: 0.72, metalness: 0.05 }),
  );
  const leafGeo = track(makeLeafGeo());
  const stemGeo = track(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.015, 0.09, 0),
        new THREE.Vector3(0.05, 0.14, 0),
      ]),
      10,
      0.024,
      8,
      false,
    ),
  );
  const tendrilGeo = track(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.05, 0.09, 0.03),
        new THREE.Vector3(0.11, 0.11, -0.02),
        new THREE.Vector3(0.09, 0.16, 0.04),
      ]),
      16,
      0.016,
      8,
      false,
    ),
  );

  // Leaf materials
  const makeLeafMat = (hex: number) =>
    track(
      new THREE.MeshPhysicalMaterial({
        color: hex,
        roughness: 0.36,
        clearcoat: 0.35,
        clearcoatRoughness: 0.25,
      }),
    );
  const brightLeafMat = makeLeafMat(0x52c256);
  const emeraldLeafMat = makeLeafMat(0x289968);
  const dragonBractMat = makeLeafMat(0x74dc4c);
  const calyxMat = makeLeafMat(0x3a9d4e);
  const berryCrownMat = makeLeafMat(0x3c4ba8);

  // Silky-smooth plump peach geometry (zero faceted shoulders)
  const peachGeo = track(new THREE.SphereGeometry(0.325, 32, 24));
  const dragonGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -0.34),
        new THREE.Vector2(0.18, -0.3),
        new THREE.Vector2(0.3, -0.12),
        new THREE.Vector2(0.31, 0.1),
        new THREE.Vector2(0.22, 0.28),
        new THREE.Vector2(0.08, 0.34),
        new THREE.Vector2(0.01, 0.35),
      ],
      26,
    ),
  );
  const strawberryGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -0.34),
        new THREE.Vector2(0.11, -0.28),
        new THREE.Vector2(0.22, -0.12),
        new THREE.Vector2(0.32, 0.08),
        new THREE.Vector2(0.3, 0.24),
        new THREE.Vector2(0.16, 0.31),
        new THREE.Vector2(0.01, 0.32),
      ],
      28,
    ),
  );
  const mangoGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -0.33),
        new THREE.Vector2(0.16, -0.28),
        new THREE.Vector2(0.28, -0.11),
        new THREE.Vector2(0.3, 0.11),
        new THREE.Vector2(0.24, 0.26),
        new THREE.Vector2(0.08, 0.32),
        new THREE.Vector2(0.01, 0.33),
      ],
      26,
    ),
  );
  const pineappleGeo = track(
    new THREE.LatheGeometry(
      [
        new THREE.Vector2(0.01, -0.31),
        new THREE.Vector2(0.18, -0.28),
        new THREE.Vector2(0.27, -0.14),
        new THREE.Vector2(0.28, 0.05),
        new THREE.Vector2(0.23, 0.2),
        new THREE.Vector2(0.11, 0.25),
        new THREE.Vector2(0.01, 0.26),
      ],
      26,
    ),
  );
  const sphereGeo = track(new THREE.SphereGeometry(0.33, 28, 22));
  const bractGeo = track(new THREE.ConeGeometry(0.075, 0.22, 8));
  const spikeGeo = track(new THREE.ConeGeometry(0.055, 0.24, 6));

  // Procedural sRGB CanvasTextures + linear bump maps
  const texPeach = makePeachTexture();
  const texDragon = makeDragonTexture();
  const texStraw = makeStrawberryTextures();
  const texOrange = makeOrangeTextures();
  const texBlue = makeBlueberryTexture();
  const texMango = makeMangoTexture();
  const texMelon = makeWatermelonTexture();
  const texPine = makePineappleTextures();

  [texPeach, texDragon, texStraw, texOrange, texBlue, texMango, texMelon, texPine].forEach((t) => {
    track(t.map);
    if (t.bump) track(t.bump);
  });

  const bodyMats: Record<FruitId, THREE.MeshPhysicalMaterial> = {
    peach: track(
      new THREE.MeshPhysicalMaterial({
        map: texPeach.map,
        roughness: 0.42,
        clearcoat: 0.35,
        clearcoatRoughness: 0.28,
        sheen: 0.65,
        sheenColor: new THREE.Color(0xffe0d6),
        sheenRoughness: 0.55,
      }),
    ),
    dragon: track(
      new THREE.MeshPhysicalMaterial({
        map: texDragon.map,
        roughness: 0.24,
        clearcoat: 0.62,
        clearcoatRoughness: 0.16,
      }),
    ),
    strawberry: track(
      new THREE.MeshPhysicalMaterial({
        map: texStraw.map,
        bumpMap: texStraw.bump,
        bumpScale: 0.025,
        roughness: 0.24,
        clearcoat: 0.68,
        clearcoatRoughness: 0.15,
      }),
    ),
    orange: track(
      new THREE.MeshPhysicalMaterial({
        map: texOrange.map,
        bumpMap: texOrange.bump,
        bumpScale: 0.02,
        roughness: 0.32,
        clearcoat: 0.5,
        clearcoatRoughness: 0.22,
      }),
    ),
    blueberry: track(
      new THREE.MeshPhysicalMaterial({
        map: texBlue.map,
        roughness: 0.34,
        clearcoat: 0.45,
        clearcoatRoughness: 0.26,
        sheen: 0.42,
        sheenColor: new THREE.Color(0xb8c8ff),
      }),
    ),
    mango: track(
      new THREE.MeshPhysicalMaterial({
        map: texMango.map,
        roughness: 0.22,
        clearcoat: 0.72,
        clearcoatRoughness: 0.14,
      }),
    ),
    watermelon: track(
      new THREE.MeshPhysicalMaterial({
        map: texMelon.map,
        roughness: 0.18,
        clearcoat: 0.78,
        clearcoatRoughness: 0.12,
      }),
    ),
    pineapple: track(
      new THREE.MeshPhysicalMaterial({
        map: texPine.map,
        bumpMap: texPine.bump,
        bumpScale: 0.032,
        roughness: 0.38,
        clearcoat: 0.32,
        clearcoatRoughness: 0.26,
      }),
    ),
  };

  function addCuteFace(parent: THREE.Group, zOffset: number, yOffset: number, eyeSpan = 0.115): void {
    const face = new THREE.Group();
    face.position.set(0, yOffset, zOffset);

    [-1, 1].forEach((dir) => {
      const eye = new THREE.Mesh(eyeGeo, eyeMat);
      eye.scale.set(0.95, 1.15, 0.72);
      eye.position.set(dir * eyeSpan, 0.02, 0);
      face.add(eye);

      const glint = new THREE.Mesh(glintGeo, glintMat);
      glint.position.set(dir * eyeSpan + 0.015, 0.042, 0.028);
      face.add(glint);

      const blush = new THREE.Mesh(blushGeo, blushMat);
      blush.position.set(dir * (eyeSpan + 0.068), -0.045, -0.018);
      face.add(blush);
    });

    const smile = new THREE.Mesh(smileGeo, eyeMat);
    smile.rotation.z = Math.PI;
    smile.position.set(0, -0.018, 0.01);
    face.add(smile);

    parent.add(face);
  }

  const juiceColors = Object.fromEntries(
    FRUIT_IDS.map((id) => [id, new THREE.Color(FRUIT_META[id].color)]),
  ) as Record<FruitId, THREE.Color>;

  function buildFruitMesh(fruitId: FruitId, radius: number, castShadow: boolean): THREE.Group {
    const root = new THREE.Group();
    const scaleFactor = radius / 0.35;

    let body: THREE.Mesh;
    if (fruitId === "peach") {
      body = new THREE.Mesh(peachGeo, bodyMats.peach);
      body.scale.set(1.06, 0.98, 0.96);
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.set(0, 0.26, 0);
      const leaf = new THREE.Mesh(leafGeo, brightLeafMat);
      leaf.position.set(0.11, 0.35, 0.04);
      leaf.rotation.set(0.1, 0.25, -0.65);
      root.add(body, stem, leaf);
      addCuteFace(root, 0.312, -0.01, 0.11);
    } else if (fruitId === "dragon") {
      body = new THREE.Mesh(dragonGeo, bodyMats.dragon);
      // 6 cute curving lime-tipped flame bracts around the dragon fruit!
      for (let i = 0; i < 6; i += 1) {
        const ang = (i / 6) * Math.PI * 2 + 0.3;
        const bract = new THREE.Mesh(bractGeo, dragonBractMat);
        bract.position.set(Math.cos(ang) * 0.28, i % 2 === 0 ? 0.14 : -0.04, Math.sin(ang) * 0.24);
        bract.rotation.z = -Math.cos(ang) * 0.85;
        bract.rotation.x = Math.sin(ang) * 0.55;
        root.add(bract);
      }
      const topBract = new THREE.Mesh(bractGeo, dragonBractMat);
      topBract.position.set(0, 0.36, 0);
      topBract.rotation.z = -0.15;
      root.add(body, topBract);
      addCuteFace(root, 0.3, -0.02, 0.1);
    } else if (fruitId === "strawberry") {
      body = new THREE.Mesh(strawberryGeo, bodyMats.strawberry);
      // Playful 6-petal green calyx crown
      for (let i = 0; i < 6; i += 1) {
        const ang = (i / 6) * Math.PI * 2;
        const petal = new THREE.Mesh(leafGeo, calyxMat);
        petal.scale.set(0.75, 0.85, 0.9);
        petal.position.set(Math.cos(ang) * 0.12, 0.32, Math.sin(ang) * 0.12);
        petal.rotation.set(Math.PI * 0.44, -ang, 0);
        root.add(petal);
      }
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.scale.setScalar(0.8);
      stem.position.set(0, 0.31, 0);
      root.add(body, stem);
      addCuteFace(root, 0.3, 0.04, 0.105);
    } else if (fruitId === "orange") {
      body = new THREE.Mesh(sphereGeo, bodyMats.orange);
      body.scale.set(1.06, 0.96, 1.02);
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.set(0, 0.28, 0);
      const leafL = new THREE.Mesh(leafGeo, brightLeafMat);
      leafL.position.set(-0.09, 0.35, 0.04);
      leafL.rotation.set(0.1, -0.2, 0.72);
      const leafR = new THREE.Mesh(leafGeo, brightLeafMat);
      leafR.position.set(0.1, 0.36, 0.02);
      leafR.rotation.set(0.1, 0.2, -0.68);
      root.add(body, stem, leafL, leafR);
      addCuteFace(root, 0.325, -0.01, 0.115);
    } else if (fruitId === "blueberry") {
      body = new THREE.Mesh(sphereGeo, bodyMats.blueberry);
      body.scale.set(1.02, 0.92, 0.98);
      // 5-point scalloped crown at top
      for (let i = 0; i < 5; i += 1) {
        const ang = (i / 5) * Math.PI * 2;
        const tip = new THREE.Mesh(spikeGeo, berryCrownMat);
        tip.scale.set(0.7, 0.42, 0.7);
        tip.position.set(Math.cos(ang) * 0.09, 0.3, Math.sin(ang) * 0.09);
        tip.rotation.z = -Math.cos(ang) * 0.48;
        tip.rotation.x = Math.sin(ang) * 0.48;
        root.add(tip);
      }
      root.add(body);
      addCuteFace(root, 0.315, -0.01, 0.11);
    } else if (fruitId === "mango") {
      body = new THREE.Mesh(mangoGeo, bodyMats.mango);
      body.rotation.z = -0.18;
      body.scale.set(1.02, 1.05, 0.94);
      const stem = new THREE.Mesh(stemGeo, stemMat);
      stem.position.set(0.05, 0.29, 0);
      const leaf = new THREE.Mesh(leafGeo, brightLeafMat);
      leaf.scale.set(1.1, 0.85, 1);
      leaf.position.set(0.17, 0.34, 0.04);
      leaf.rotation.set(0.1, 0.2, -0.85);
      root.add(body, stem, leaf);
      addCuteFace(root, 0.285, -0.01, 0.098);
    } else if (fruitId === "watermelon") {
      body = new THREE.Mesh(sphereGeo, bodyMats.watermelon);
      body.scale.set(1.08, 0.98, 1.02);
      const tendril = new THREE.Mesh(tendrilGeo, calyxMat);
      tendril.position.set(0, 0.31, 0);
      root.add(body, tendril);
      addCuteFace(root, 0.328, -0.01, 0.118);
    } else {
      // Pineapple with spiky multi-tier leafy rosette crown!
      body = new THREE.Mesh(pineappleGeo, bodyMats.pineapple);
      body.position.y = -0.05;
      for (let i = 0; i < 7; i += 1) {
        const ang = (i / 7) * Math.PI * 2;
        const leaf = new THREE.Mesh(spikeGeo, emeraldLeafMat);
        leaf.position.set(Math.cos(ang) * 0.08, 0.28, Math.sin(ang) * 0.08);
        leaf.rotation.z = -Math.cos(ang) * 0.45;
        leaf.rotation.x = Math.sin(ang) * 0.45;
        root.add(leaf);
      }
      const centerLeaf = new THREE.Mesh(spikeGeo, brightLeafMat);
      centerLeaf.scale.set(1.05, 1.18, 1.05);
      centerLeaf.position.set(0, 0.34, 0);
      root.add(body, centerLeaf);
      addCuteFace(root, 0.275, -0.06, 0.098);
    }

    root.scale.setScalar(scaleFactor);
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = castShadow;
        obj.receiveShadow = true;
      }
    });
    return root;
  }

  return {
    buildFruitMesh,
    getJuiceColor: (id) => juiceColors[id],
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
