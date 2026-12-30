"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { isMotionReduced } from "@/lib/motion/gsap-client";
import { cn } from "@/lib/utils/cn";

/**
 * Builds a subtle procedural matte-slate bump/roughness canvas texture
 * so the 3D obsidian board feels carved from real stone with zero network fetch.
 */
function createSlateTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#22262f";
    ctx.fillRect(0, 0, size, size);
    const img = ctx.getImageData(0, 0, size, size);
    let seed = 4219;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    for (let i = 0; i < img.data.length; i += 4) {
      const grain = Math.floor((rand() - 0.5) * 26);
      img.data[i] = Math.min(255, Math.max(0, 34 + grain));
      img.data[i + 1] = Math.min(255, Math.max(0, 38 + grain));
      img.data[i + 2] = Math.min(255, Math.max(0, 47 + grain));
      img.data[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);

    // Subtle hairline mineral veins
    ctx.strokeStyle = "rgba(244,242,236,0.06)";
    ctx.lineWidth = 1;
    for (let v = 0; v < 5; v++) {
      ctx.beginPath();
      ctx.moveTo(0, v * 52 + rand() * 20);
      ctx.bezierCurveTo(
        80,
        v * 52 + (rand() - 0.5) * 35,
        175,
        v * 52 + (rand() - 0.5) * 35,
        size,
        v * 52 + rand() * 25,
      );
      ctx.stroke();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildXMesh(material: THREE.Material): THREE.Group {
  const group = new THREE.Group();
  const barGeo = new THREE.BoxGeometry(0.92, 0.14, 0.18);
  const a = new THREE.Mesh(barGeo, material);
  a.rotation.y = Math.PI / 4;
  a.castShadow = true;
  a.receiveShadow = true;
  const b = new THREE.Mesh(barGeo, material);
  b.rotation.y = -Math.PI / 4;
  b.castShadow = true;
  b.receiveShadow = true;
  group.add(a, b);
  return group;
}

function buildOMesh(material: THREE.Material): THREE.Mesh {
  const geo = new THREE.TorusGeometry(0.32, 0.105, 18, 42);
  const mesh = new THREE.Mesh(geo, material);
  mesh.rotation.x = Math.PI / 2;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

interface HeroBoard3DProps {
  className?: string;
}

/**
 * Interactive Three.js r188 Midnight Tabletop obsidian Tic Tac Toe sculpture.
 * - Falls back cleanly to the static studio photo if WebGL is unavailable or reduced motion is active.
 * - Follows pointer inertia with heavy stone damping; click triggers a gentle piece wave.
 * - Full resource disposal + forceContextLoss() on unmount.
 */
export function HeroBoard3D({ className }: HeroBoard3DProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [fallbackToPhoto, setFallbackToPhoto] = useState<boolean>(() => isMotionReduced());

  useEffect(() => {
    const container = containerRef.current;
    if (!container || fallbackToPhoto) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      const id = window.requestAnimationFrame(() => setFallbackToPhoto(true));
      return () => window.cancelAnimationFrame(id);
    }

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    canvas.className = "block h-full w-full cursor-grab active:cursor-grabbing";
    container.innerHTML = "";
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 40);
    camera.position.set(0, 6.2, 7.6);
    camera.lookAt(0, -0.05, 0);

    // Warm desk-lamp key light + cool ambient fill + subtle brass rim
    const ambient = new THREE.AmbientLight(0xd9dee8, 0.52);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffe1ba, 2.75);
    keyLight.position.set(4.5, 6.2, 3.8);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 18;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x4dd0c4, 1.05);
    rimLight.position.set(-4.8, 2.8, -3.5);
    scene.add(rimLight);

    const fillWarm = new THREE.PointLight(0xf0a44d, 4.2, 14, 2);
    fillWarm.position.set(2.8, 2.4, -2.1);
    scene.add(fillWarm);

    // Board root group for smooth pointer parallax tilt (angles ±45° X bars cleanly off-axis)
    const boardGroup = new THREE.Group();
    boardGroup.rotation.set(0.06, -0.34, 0);
    scene.add(boardGroup);

    const slateTex = createSlateTexture();
    const slateMat = new THREE.MeshStandardMaterial({
      map: slateTex,
      bumpMap: slateTex,
      bumpScale: 0.025,
      color: 0x242832,
      roughness: 0.72,
      metalness: 0.18,
    });
    const grooveMat = new THREE.MeshStandardMaterial({
      color: 0x0f1217,
      roughness: 0.85,
      metalness: 0.1,
    });
    const tealMat = new THREE.MeshStandardMaterial({
      color: 0x4dd0c4,
      roughness: 0.26,
      metalness: 0.58,
      emissive: 0x0d3a36,
      emissiveIntensity: 0.28,
    });
    const brassMat = new THREE.MeshStandardMaterial({
      color: 0xf0a44d,
      roughness: 0.24,
      metalness: 0.84,
      emissive: 0x3b2205,
      emissiveIntensity: 0.22,
    });

    // Main obsidian slab
    const baseGeo = new THREE.BoxGeometry(3.85, 0.34, 3.85);
    const baseMesh = new THREE.Mesh(baseGeo, slateMat);
    baseMesh.position.y = -0.17;
    baseMesh.receiveShadow = true;
    baseMesh.castShadow = true;
    boardGroup.add(baseMesh);

    // Brass bottom chamfer strip
    const trimGeo = new THREE.BoxGeometry(3.92, 0.045, 3.92);
    const trimMesh = new THREE.Mesh(trimGeo, brassMat);
    trimMesh.position.y = -0.34;
    boardGroup.add(trimMesh);

    // 9 slightly recessed wells (winning diagonal tiles catch soft teal bounce light)
    const tileGeo = new THREE.BoxGeometry(1.06, 0.06, 1.06);
    const winTileMat = new THREE.MeshStandardMaterial({
      color: 0x16292a,
      roughness: 0.7,
      metalness: 0.25,
      emissive: 0x4dd0c4,
      emissiveIntensity: 0.18,
    });
    const spacing = 1.18;
    for (let r = -1; r <= 1; r++) {
      for (let c = -1; c <= 1; c++) {
        const isWinTile = r === c;
        const tile = new THREE.Mesh(tileGeo, isWinTile ? winTileMat : grooveMat);
        tile.position.set(c * spacing, 0.005, r * spacing);
        tile.receiveShadow = true;
        boardGroup.add(tile);
      }
    }

    // Winning diagonal of teal X pieces + two brushed-brass O rings
    const pieceTargets: Array<{ obj: THREE.Object3D; baseY: number; phase: number }> = [];
    const xCoords: Array<[number, number]> = [
      [-1, -1],
      [0, 0],
      [1, 1],
    ];
    xCoords.forEach(([c, r], idx) => {
      const piece = buildXMesh(tealMat);
      piece.position.set(c * spacing, 0.14, r * spacing);
      boardGroup.add(piece);
      pieceTargets.push({ obj: piece, baseY: 0.14, phase: idx * 0.45 });
    });

    const oCoords: Array<[number, number]> = [
      [1, -1],
      [-1, 1],
    ];
    oCoords.forEach(([c, r], idx) => {
      const ring = buildOMesh(brassMat);
      ring.position.set(c * spacing, 0.14, r * spacing);
      boardGroup.add(ring);
      pieceTargets.push({ obj: ring, baseY: 0.14, phase: (idx + 3) * 0.45 });
    });

    // Subtle floating brass/teal ambient motes (minimal — 18 tiny particles for depth)
    const moteCount = 18;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i++) {
      motePositions[i * 3] = (Math.sin(i * 12.7) * 0.5) * 6.5;
      motePositions[i * 3 + 1] = 0.3 + ((i * 0.37) % 2.4);
      motePositions[i * 3 + 2] = (Math.cos(i * 9.3) * 0.5) * 5.2;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute("position", new THREE.BufferAttribute(motePositions, 3));
    const moteMat = new THREE.PointsMaterial({
      color: 0xf0a44d,
      size: 0.045,
      transparent: true,
      opacity: 0.45,
      sizeAttenuation: true,
    });
    const motes = new THREE.Points(moteGeo, moteMat);
    scene.add(motes);

    // Pointer tracking + click wave
    let targetRotX = 0.06;
    let targetRotY = -0.34;
    let waveStart = -10;
    const timer = new THREE.Timer();
    timer.connect(document);

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      targetRotY = -0.34 + nx * 0.28;
      targetRotX = 0.06 + ny * 0.14;
    };

    const onPointerLeave = () => {
      targetRotX = 0.06;
      targetRotY = -0.34;
    };

    const onPointerDown = () => {
      waveStart = timer.getElapsed();
    };

    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });
    container.addEventListener("pointerdown", onPointerDown, { passive: true });

    const resizeObserver = new ResizeObserver(() => {
      const nextW = Math.max(1, container.clientWidth);
      const nextH = Math.max(1, container.clientHeight);
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setSize(nextW, nextH);
    });
    resizeObserver.observe(container);

    const animate = () => {
      timer.update();
      const elapsed = timer.getElapsed();

      // Smooth heavy-stone damping toward pointer target + calm idle sway
      const idleY = Math.sin(elapsed * 0.48) * 0.06;
      const idleX = Math.cos(elapsed * 0.34) * 0.025;
      boardGroup.rotation.y += (targetRotY + idleY - boardGroup.rotation.y) * 0.06;
      boardGroup.rotation.x += (targetRotX + idleX - boardGroup.rotation.x) * 0.06;
      boardGroup.position.y = Math.sin(elapsed * 0.8) * 0.045;

      // Subtle click ripple across pieces
      const waveAge = elapsed - waveStart;
      for (const item of pieceTargets) {
        let lift = 0;
        if (waveAge >= 0 && waveAge < 1.3) {
          const local = Math.max(0, waveAge - item.phase * 0.18);
          if (local < 0.7) {
            lift = Math.sin((local / 0.7) * Math.PI) * 0.36;
          }
        }
        item.obj.position.y = item.baseY + lift;
      }

      motes.rotation.y = elapsed * 0.035;
      renderer.render(scene, camera);
    };

    renderer.setAnimationLoop(animate);

    return () => {
      renderer.setAnimationLoop(null);
      resizeObserver.disconnect();
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerleave", onPointerLeave);
      container.removeEventListener("pointerdown", onPointerDown);
      timer.dispose();

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) {
            obj.material.forEach((m) => m.dispose());
          } else {
            obj.material.dispose();
          }
        }
      });
      slateTex.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }, [fallbackToPhoto]);

  if (fallbackToPhoto) {
    return (
      <div className={cn("relative h-full w-full overflow-hidden bg-bg-base", className)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/art/game-tic-tac-toe.jpg"
          alt="Carved obsidian slate Tic Tac Toe board with teal X and brass O tokens"
          className="block h-full w-full object-cover object-center"
        />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      title="Move cursor or click to interact"
      className={cn("relative h-full w-full overflow-hidden bg-transparent", className)}
    />
  );
}
