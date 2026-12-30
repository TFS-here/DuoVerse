"use client";

import * as THREE from "three";

export interface TabletopMaterialSet {
  slate: THREE.MeshStandardMaterial;
  groove: THREE.MeshStandardMaterial;
  winTile: THREE.MeshStandardMaterial;
  walnut: THREE.MeshStandardMaterial;
  tealCeramic: THREE.MeshPhysicalMaterial;
  brass: THREE.MeshStandardMaterial;
  roseAlloy: THREE.MeshStandardMaterial;
  ivoryCard: THREE.MeshStandardMaterial;
  felt: THREE.MeshStandardMaterial;
  slateTexture: THREE.CanvasTexture;
  bumpTexture: THREE.CanvasTexture;
  contactShadowTexture: THREE.CanvasTexture;
  dispose: () => void;
}

/** Deterministic PRNG for procedural stone grain & veins. */
function makeRand(seedInit: number): () => number {
  let seed = seedInit;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function buildSlateTextures(): {
  colorTex: THREE.CanvasTexture;
  bumpTex: THREE.CanvasTexture;
} {
  const size = 256;
  const rand = makeRand(4219);

  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cCtx = colorCanvas.getContext("2d");

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d");

  if (cCtx && bCtx) {
    const cImg = cCtx.createImageData(size, size);
    const bImg = bCtx.createImageData(size, size);
    for (let i = 0; i < cImg.data.length; i += 4) {
      const g = Math.floor((rand() - 0.5) * 28);
      cImg.data[i] = Math.min(255, Math.max(0, 68 + g));
      cImg.data[i + 1] = Math.min(255, Math.max(0, 76 + g));
      cImg.data[i + 2] = Math.min(255, Math.max(0, 90 + g));
      cImg.data[i + 3] = 255;

      const b = Math.min(255, Math.max(0, 128 + g * 2));
      bImg.data[i] = b;
      bImg.data[i + 1] = b;
      bImg.data[i + 2] = b;
      bImg.data[i + 3] = 255;
    }
    cCtx.putImageData(cImg, 0, 0);
    bCtx.putImageData(bImg, 0, 0);

    // Subtle mineral veins
    cCtx.strokeStyle = "rgba(244,242,236,0.095)";
    cCtx.lineWidth = 1.2;
    bCtx.strokeStyle = "rgba(95,95,95,0.4)";
    bCtx.lineWidth = 1;
    for (let v = 0; v < 5; v++) {
      const y0 = v * 52 + rand() * 20;
      const y1 = v * 52 + (rand() - 0.5) * 35;
      const y2 = v * 52 + (rand() - 0.5) * 35;
      const y3 = v * 52 + rand() * 25;
      cCtx.beginPath();
      cCtx.moveTo(0, y0);
      cCtx.bezierCurveTo(80, y1, 175, y2, size, y3);
      cCtx.stroke();
      bCtx.beginPath();
      bCtx.moveTo(0, y0);
      bCtx.bezierCurveTo(80, y1, 175, y2, size, y3);
      bCtx.stroke();
    }
  }

  const colorTex = new THREE.CanvasTexture(colorCanvas);
  colorTex.wrapS = THREE.RepeatWrapping;
  colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.colorSpace = THREE.SRGBColorSpace;

  const bumpTex = new THREE.CanvasTexture(bumpCanvas);
  bumpTex.wrapS = THREE.RepeatWrapping;
  bumpTex.wrapT = THREE.RepeatWrapping;
  // Scalar bump map stays in linear (default) color space.

  return { colorTex, bumpTex };
}

/** Soft radial contact-shadow texture replacing expensive dynamic shadow passes on standard tier. */
export function buildContactShadowTexture(): THREE.CanvasTexture {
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
    grad.addColorStop(0, "rgba(0,0,0,0.58)");
    grad.addColorStop(0.6, "rgba(0,0,0,0.22)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createTabletopMaterials(): TabletopMaterialSet {
  const { colorTex: slateTexture, bumpTex: bumpTexture } = buildSlateTextures();
  const contactShadowTexture = buildContactShadowTexture();

  const slate = new THREE.MeshStandardMaterial({
    map: slateTexture,
    bumpMap: bumpTexture,
    bumpScale: 0.03,
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.22,
  });

  const groove = new THREE.MeshStandardMaterial({
    color: 0x0e1116,
    roughness: 0.88,
    metalness: 0.06,
  });

  const winTile = new THREE.MeshStandardMaterial({
    color: 0x162428,
    roughness: 0.68,
    metalness: 0.22,
    emissive: 0x4dd0c4,
    emissiveIntensity: 0.14,
  });

  const walnut = new THREE.MeshStandardMaterial({
    color: 0x563e2a,
    bumpMap: bumpTexture,
    bumpScale: 0.018,
    roughness: 0.72,
    metalness: 0.06,
  });

  const tealCeramic = new THREE.MeshPhysicalMaterial({
    color: 0x4dd0c4,
    roughness: 0.22,
    metalness: 0.35,
    clearcoat: 0.52,
    clearcoatRoughness: 0.18,
    emissive: 0x0b3632,
    emissiveIntensity: 0.22,
  });

  const brass = new THREE.MeshStandardMaterial({
    color: 0xf0a44d,
    roughness: 0.22,
    metalness: 0.86,
    emissive: 0x3a2004,
    emissiveIntensity: 0.14,
  });

  const roseAlloy = new THREE.MeshStandardMaterial({
    color: 0xee8a8e,
    roughness: 0.24,
    metalness: 0.78,
    emissive: 0x3b1719,
    emissiveIntensity: 0.12,
  });

  const ivoryCard = new THREE.MeshStandardMaterial({
    color: 0xf4f2ec,
    roughness: 0.78,
    metalness: 0.02,
  });

  const felt = new THREE.MeshStandardMaterial({
    color: 0x161b21,
    roughness: 0.94,
    metalness: 0,
  });

  return {
    slate,
    groove,
    winTile,
    walnut,
    tealCeramic,
    brass,
    roseAlloy,
    ivoryCard,
    felt,
    slateTexture,
    bumpTexture,
    contactShadowTexture,
    dispose: () => {
      slate.dispose();
      groove.dispose();
      winTile.dispose();
      walnut.dispose();
      tealCeramic.dispose();
      brass.dispose();
      roseAlloy.dispose();
      ivoryCard.dispose();
      felt.dispose();
      slateTexture.dispose();
      bumpTexture.dispose();
      contactShadowTexture.dispose();
    },
  };
}
