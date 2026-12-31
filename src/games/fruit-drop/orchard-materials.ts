"use client";

import * as THREE from "three";

/**
 * Artisan honey-oak, oiled walnut, satin antique brass, and crystal glass materials
 * crafted to harmonize with the sunlit golden-hour orchard backdrop (`orchard-backdrop.jpg`).
 * Keeps DuoVerse's shared `src/lib/3d/materials.ts` untouched for other games.
 */

export interface OrchardCabinetMaterials {
  oakSlats: THREE.MeshStandardMaterial;
  walnutFrame: THREE.MeshStandardMaterial;
  brass: THREE.MeshStandardMaterial;
  brassAccent: THREE.MeshStandardMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  glassFront: THREE.MeshPhysicalMaterial | THREE.MeshStandardMaterial;
  glassRim: THREE.MeshPhysicalMaterial;
  pitCushion: THREE.MeshStandardMaterial;
  leafPin: THREE.MeshStandardMaterial;
  dispose: () => void;
}

function makeRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

/** Procedural vertical fluted honey-oak slat back wall with strong figure-ground contrast. */
function buildOakSlatTextures(): {
  colorTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
} {
  const size = 512;
  const slatCount = 12;
  const slatW = size / slatCount;
  const rand = makeRand(9137);

  const cCanvas = document.createElement("canvas");
  cCanvas.width = size;
  cCanvas.height = size;
  const cCtx = cCanvas.getContext("2d");

  const bCanvas = document.createElement("canvas");
  bCanvas.width = size;
  bCanvas.height = size;
  const bCtx = bCanvas.getContext("2d");

  if (cCtx && bCtx) {
    // Warm sunlit golden-oak groove base (so dark avocado & pomegranate stay crisp)
    cCtx.fillStyle = "#5f4831";
    cCtx.fillRect(0, 0, size, size);
    bCtx.fillStyle = "#222222";
    bCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < slatCount; i += 1) {
      const x0 = i * slatW;
      const gap = 3.0;
      const w = slatW - gap * 2;
      const toneShift = Math.floor((rand() - 0.5) * 14);
      const r = 148 + toneShift;
      const g = 118 + Math.floor(toneShift * 0.8);
      const b = 86 + Math.floor(toneShift * 0.55);

      const grad = cCtx.createLinearGradient(x0 + gap, 0, x0 + gap + w, 0);
      grad.addColorStop(0, `rgb(${r - 16},${g - 13},${b - 10})`);
      grad.addColorStop(0.28, `rgb(${r + 12},${g + 9},${b + 6})`);
      grad.addColorStop(0.68, `rgb(${r + 4},${g + 2},${b + 1})`);
      grad.addColorStop(1, `rgb(${r - 18},${g - 15},${b - 11})`);
      cCtx.fillStyle = grad;
      cCtx.fillRect(x0 + gap, 0, w, size);

      const bGrad = bCtx.createLinearGradient(x0 + gap, 0, x0 + gap + w, 0);
      bGrad.addColorStop(0, "#707070");
      bGrad.addColorStop(0.18, "#e6e6e6");
      bGrad.addColorStop(0.82, "#dcdcdc");
      bGrad.addColorStop(1, "#666666");
      bCtx.fillStyle = bGrad;
      bCtx.fillRect(x0 + gap, 0, w, size);

      // Fine vertical wood grain streaks
      for (let s = 0; s < 14; s += 1) {
        const sx = x0 + gap + 2 + rand() * (w - 4);
        const alpha = 0.05 + rand() * 0.07;
        cCtx.strokeStyle = rand() > 0.45 ? `rgba(28,18,10,${alpha})` : `rgba(170,132,88,${alpha * 0.7})`;
        cCtx.lineWidth = 0.8 + rand() * 1.4;
        cCtx.beginPath();
        cCtx.moveTo(sx, 0);
        cCtx.bezierCurveTo(
          sx + (rand() - 0.5) * 3,
          size * 0.33,
          sx + (rand() - 0.5) * 3,
          size * 0.66,
          sx + (rand() - 0.5) * 2,
          size,
        );
        cCtx.stroke();
      }
    }
  }

  const colorTex = new THREE.CanvasTexture(cCanvas);
  colorTex.wrapS = THREE.RepeatWrapping;
  colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.repeat.set(2.2, 2.5);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.anisotropy = 4;

  const bumpTex = new THREE.CanvasTexture(bCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;
  bumpTex.repeat.set(2.2, 2.5);

  return { colorTex, bumpTex };
}

/** Procedural rich oiled walnut wood grain for frame beams, chutes, and terrace ledge. */
function buildWalnutTextures(): {
  colorTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
} {
  const width = 512;
  const height = 256;
  const rand = makeRand(3319);

  const cCanvas = document.createElement("canvas");
  cCanvas.width = width;
  cCanvas.height = height;
  const cCtx = cCanvas.getContext("2d");

  const bCanvas = document.createElement("canvas");
  bCanvas.width = width;
  bCanvas.height = height;
  const bCtx = bCanvas.getContext("2d");

  if (cCtx && bCtx) {
    cCtx.fillStyle = "#5c3f26";
    cCtx.fillRect(0, 0, width, height);
    bCtx.fillStyle = "#888888";
    bCtx.fillRect(0, 0, width, height);

    for (let i = 0; i < 90; i += 1) {
      const y = rand() * height;
      const dark = rand() > 0.35;
      cCtx.strokeStyle = dark
        ? `rgba(42,26,14,${0.12 + rand() * 0.2})`
        : `rgba(148,106,66,${0.1 + rand() * 0.14})`;
      cCtx.lineWidth = 1.2 + rand() * 4;
      cCtx.beginPath();
      cCtx.moveTo(0, y);
      cCtx.bezierCurveTo(
        width * 0.32,
        y + (rand() - 0.5) * 18,
        width * 0.68,
        y + (rand() - 0.5) * 18,
        width,
        y + (rand() - 0.5) * 12,
      );
      cCtx.stroke();

      bCtx.strokeStyle = dark ? "rgba(90,90,90,0.35)" : "rgba(175,175,175,0.28)";
      bCtx.lineWidth = 1 + rand() * 2.5;
      bCtx.beginPath();
      bCtx.moveTo(0, y);
      bCtx.lineTo(width, y + (rand() - 0.5) * 8);
      bCtx.stroke();
    }
  }

  const colorTex = new THREE.CanvasTexture(cCanvas);
  colorTex.wrapS = THREE.RepeatWrapping;
  colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.anisotropy = 4;

  const bumpTex = new THREE.CanvasTexture(bCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;

  return { colorTex, bumpTex };
}

/** Soft radial shadow disc pinned behind hanging fruits so they sit physically on the slat wall. */
function buildFruitContactShadowTex(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.08,
      size / 2,
      size / 2,
      size * 0.48,
    );
    grad.addColorStop(0, "rgba(14,10,6,0.58)");
    grad.addColorStop(0.55, "rgba(18,12,8,0.26)");
    grad.addColorStop(1, "rgba(18,12,8,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createOrchardCabinetMaterials(highTier: boolean): OrchardCabinetMaterials {
  const oak = buildOakSlatTextures();
  const walnut = buildWalnutTextures();
  const shadowTex = buildFruitContactShadowTex();

  const oakSlats = new THREE.MeshStandardMaterial({
    map: oak.colorTex,
    bumpMap: oak.bumpTex,
    bumpScale: 0.06,
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.04,
    envMapIntensity: 0.55,
  });

  const walnutFrame = new THREE.MeshStandardMaterial({
    map: walnut.colorTex,
    bumpMap: walnut.bumpTex,
    bumpScale: 0.028,
    color: 0xffffff,
    roughness: 0.48,
    metalness: 0.06,
    envMapIntensity: 0.85,
  });

  const brass = new THREE.MeshStandardMaterial({
    color: 0xdca448,
    roughness: 0.31,
    metalness: 0.84,
    emissive: 0x261504,
    emissiveIntensity: 0.04,
    envMapIntensity: 0.92,
  });

  const brassAccent = new THREE.MeshStandardMaterial({
    color: 0xc98f3a,
    roughness: 0.36,
    metalness: 0.8,
    envMapIntensity: 0.86,
  });

  const pitCushion = new THREE.MeshStandardMaterial({
    map: oak.colorTex,
    color: 0xa68356,
    roughness: 0.62,
    metalness: 0.08,
    envMapIntensity: 0.7,
  });

  const leafPin = new THREE.MeshStandardMaterial({
    color: 0x5c8546,
    roughness: 0.56,
    metalness: 0.04,
    envMapIntensity: 0.8,
  });

  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });

  // Crystal-clear optical museum glass (zero milky haze or blown-out refraction orb)
  const glassFront = highTier
    ? new THREE.MeshPhysicalMaterial({
        color: 0xe8f5ef,
        transparent: true,
        opacity: 0.14,
        roughness: 0.14,
        metalness: 0.08,
        clearcoat: 0.45,
        clearcoatRoughness: 0.16,
        depthWrite: false,
        envMapIntensity: 0.65,
      })
    : new THREE.MeshStandardMaterial({
        color: 0xdff2ec,
        transparent: true,
        opacity: 0.14,
        roughness: 0.16,
        metalness: 0.08,
        depthWrite: false,
      });

  const glassRim = new THREE.MeshPhysicalMaterial({
    color: 0xf4fbf7,
    transparent: true,
    opacity: 0.42,
    roughness: 0.12,
    metalness: 0.12,
    clearcoat: 0.65,
    clearcoatRoughness: 0.1,
    depthWrite: false,
    envMapIntensity: 0.85,
  });

  return {
    oakSlats,
    walnutFrame,
    brass,
    brassAccent,
    contactShadowMat,
    glassFront,
    glassRim,
    pitCushion,
    leafPin,
    dispose: () => {
      oakSlats.dispose();
      walnutFrame.dispose();
      brass.dispose();
      brassAccent.dispose();
      contactShadowMat.dispose();
      glassFront.dispose();
      glassRim.dispose();
      pitCushion.dispose();
      leafPin.dispose();
      oak.colorTex.dispose();
      oak.bumpTex.dispose();
      walnut.colorTex.dispose();
      walnut.bumpTex.dispose();
      shadowTex.dispose();
    },
  };
}
