"use client";

import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import { MemoryMatchBoard } from "@/games/memory-match/components/memory-match-board";
import {
  describeMemoryCardForA11y,
  MEMORY_CARD_COUNT,
  MEMORY_COLS,
  MEMORY_FACE_LABELS,
  type MemoryFaceId,
  type PublicMemoryCard,
} from "@/games/memory-match/engine";
import { createTabletopMaterials } from "@/lib/3d/materials";

interface MemoryMatchBoard3DProps {
  cards: readonly PublicMemoryCard[];
  p1Name: string;
  p2Name: string;
  disabled?: boolean;
  onFlipCard: (index: number) => void;
}

const FACE_GLYPHS: Record<MemoryFaceId, string> = {
  star: "★",
  heart: "♥",
  moon: "☾",
  sun: "☀",
  diamond: "◆",
  clover: "♣",
  bolt: "⚡",
  crown: "♛",
};

function createCardFaceTexture(face: MemoryFaceId): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#f4f2ec";
    ctx.fillRect(0, 0, 256, 320);

    ctx.strokeStyle = "rgba(14,16,19,0.16)";
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, 220, 284);

    ctx.fillStyle = "#122b2b";
    ctx.font = "bold 124px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(FACE_GLYPHS[face], 128, 134);

    ctx.fillStyle = "#101318";
    ctx.font = "700 40px system-ui, sans-serif";
    ctx.fillText(MEMORY_FACE_LABELS[face], 128, 246);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createCardBackTexture(): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 320;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#1a1f28";
    ctx.fillRect(0, 0, 256, 320);

    ctx.strokeStyle = "rgba(240,164,77,0.45)";
    ctx.lineWidth = 4;
    ctx.strokeRect(18, 18, 220, 284);

    ctx.strokeStyle = "#4dd0c4";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(106, 160, 42, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = "#f0a44d";
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(150, 160, 42, 0, Math.PI * 2);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Playable Three.js r188 3D Memory Match card table:
 * - Physical arc lift when flipping so beveled cards never clip the felt table
 * - Hidden cards never assign face textures (strictly preserves Stage 7 anti-cheat)
 * - Synchronized sr-only accessible 4×4 card grid
 */
export function MemoryMatchBoard3D({
  cards,
  p1Name,
  p2Name,
  disabled = false,
  onFlipCard,
}: MemoryMatchBoard3DProps) {
  const cardsRef = useRef(cards);
  const disabledRef = useRef(disabled);
  const onFlipRef = useRef(onFlipCard);

  useEffect(() => {
    cardsRef.current = cards;
    disabledRef.current = disabled;
    onFlipRef.current = onFlipCard;
  }, [cards, disabled, onFlipCard]);

  const buildScene = useCallback(({ scene, camera, container, quality }: SceneBuildContext) => {
    camera.fov = 35;
    camera.position.set(0, 6.2, 4.9);
    camera.lookAt(0, -0.05, 0);
    camera.updateProjectionMatrix();

    scene.add(new THREE.AmbientLight(0xd9dee8, 0.5));
    const keyLight = new THREE.DirectionalLight(0xffe1ba, 2.5);
    keyLight.position.set(4, 7, 4);
    if (quality.enableShadows) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.normalBias = 0.025;
      keyLight.shadow.autoUpdate = false;
      keyLight.shadow.needsUpdate = true;
    }
    scene.add(keyLight);

    const mats = createTabletopMaterials();
    const backTex = createCardBackTexture();
    const faceTexCache = new Map<MemoryFaceId, THREE.CanvasTexture>();
    const faceMatCache = new Map<MemoryFaceId, THREE.MeshStandardMaterial>();
    const backMat = new THREE.MeshStandardMaterial({ map: backTex, roughness: 0.72, metalness: 0.14 });
    const edgeMat = mats.ivoryCard;

    const getFaceMat = (face: MemoryFaceId) => {
      let cached = faceMatCache.get(face);
      if (!cached) {
        const tex = createCardFaceTexture(face);
        faceTexCache.set(face, tex);
        cached = new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.94,
          metalness: 0.0,
          envMapIntensity: 0.15,
        });
        faceMatCache.set(face, cached);
      }
      return cached;
    };

    const table = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.24, 5.2), mats.felt);
    table.position.y = -0.14;
    table.receiveShadow = true;
    table.matrixAutoUpdate = false;
    table.updateMatrix();
    scene.add(table);

    const cardGeo = new THREE.BoxGeometry(0.86, 0.05, 1.06);
    const hitGeo = new THREE.PlaneGeometry(0.9, 1.1);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    const cardMeshes: THREE.Mesh[] = [];
    const hitPlanes: THREE.Mesh[] = [];
    const flipAngles = new Float32Array(MEMORY_CARD_COUNT);

    for (let i = 0; i < MEMORY_CARD_COUNT; i++) {
      const r = Math.floor(i / MEMORY_COLS);
      const c = i % MEMORY_COLS;
      const x = (c - 1.5) * 1.04;
      const z = (r - 1.5) * 1.2;

      // Material order on BoxGeometry: [+x, -x, +y (top=back), -y (bottom=face), +z, -z]
      const mesh = new THREE.Mesh(cardGeo, [edgeMat, edgeMat, backMat, edgeMat, edgeMat, edgeMat]);
      mesh.position.set(x, 0.02, z);
      mesh.castShadow = quality.enableShadows;
      mesh.receiveShadow = true;
      scene.add(mesh);
      cardMeshes.push(mesh);

      const hit = new THREE.Mesh(hitGeo, hitMat);
      hit.rotation.x = -Math.PI / 2;
      hit.position.set(x, 0.08, z);
      hit.userData = { index: i };
      hit.layers.enable(1);
      scene.add(hit);
      hitPlanes.push(hit);
    }

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let hoveredIdx: number | null = null;

    const pickCard = (e: PointerEvent): number | null => {
      const rect = container.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitPlanes, false);
      if (hits.length === 0) return null;
      return (hits[0]?.object.userData as { index: number }).index;
    };

    const onPointerMove = (e: PointerEvent) => {
      const idx = pickCard(e);
      hoveredIdx = idx;
      const card = idx !== null ? cardsRef.current[idx] : null;
      container.style.cursor =
        idx !== null && !disabledRef.current && card && card.face === null && card.matchedBy === null
          ? "pointer"
          : "default";
    };

    const onPointerLeave = () => {
      hoveredIdx = null;
      container.style.cursor = "default";
    };

    const onClick = (e: PointerEvent) => {
      const idx = pickCard(e);
      if (idx === null || disabledRef.current) return;
      const card = cardsRef.current[idx];
      if (!card || card.face !== null || card.matchedBy !== null) return;
      onFlipRef.current(idx);
    };

    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });
    container.addEventListener("click", onClick);

    return {
      onFrame: () => {
        const list = cardsRef.current;
        for (let i = 0; i < MEMORY_CARD_COUNT; i++) {
          const card = list[i] ?? { face: null, matchedBy: null };
          const mesh = cardMeshes[i]!;
          const isFaceUp = card.face !== null;
          const matsArr = mesh.material as THREE.Material[];

          // Only assign face texture while revealed/matched (anti-cheat: never leaks hidden faces)
          if (card.face !== null) {
            const fm = getFaceMat(card.face);
            if (matsArr[3] !== fm) matsArr[3] = fm;
          } else if (matsArr[3] !== edgeMat) {
            matsArr[3] = edgeMat;
          }

          const targetAngle = isFaceUp ? Math.PI : 0;
          const prev = flipAngles[i] ?? 0;
          const next = prev + (targetAngle - prev) * 0.16;
          flipAngles[i] = next;

          const midFlipLift = Math.sin((next / Math.PI) * Math.PI) * 0.5;
          const hoverLift =
            hoveredIdx === i && !isFaceUp && !disabledRef.current ? 0.08 : 0;
          const matchedOffset = card.matchedBy !== null ? 0.015 : 0;

          mesh.rotation.x = next;
          mesh.position.y = 0.02 + midFlipLift + hoverLift + matchedOffset;
        }
      },
      dispose: () => {
        container.removeEventListener("pointermove", onPointerMove);
        container.removeEventListener("pointerleave", onPointerLeave);
        container.removeEventListener("click", onClick);
        hitMat.dispose();
        backMat.dispose();
        backTex.dispose();
        faceMatCache.forEach((m) => m.dispose());
        faceTexCache.forEach((t) => t.dispose());
        mats.dispose();
      },
    };
  }, []);

  return (
    <div className="relative mx-auto w-full max-w-[420px]">
      <div className="dv-surface aspect-[11/10] w-full overflow-hidden rounded-[var(--radius-xl)] bg-[radial-gradient(circle_at_55%_25%,#1b2628_0%,#111419_65%,#0e1013_100%)]">
        <Canvas3DHost
          build={buildScene}
          ariaLabel="3D Memory Match card table"
          fallback={
            <MemoryMatchBoard
              cards={cards}
              p1Name={p1Name}
              p2Name={p2Name}
              disabled={disabled}
              onFlipCard={onFlipCard}
            />
          }
        />
      </div>

      {/* Synchronized screen-reader & keyboard grid */}
      <div role="grid" aria-label="Memory Match card controls" className="sr-only">
        {Array.from({ length: MEMORY_CARD_COUNT }, (_, idx) => {
          const card = cards[idx] ?? { face: null, matchedBy: null };
          const ownerName =
            card.matchedBy === 1 ? p1Name : card.matchedBy === 2 ? p2Name : undefined;
          const canFlip = !disabled && card.face === null && card.matchedBy === null;
          return (
            <button
              key={idx}
              type="button"
              role="gridcell"
              aria-label={describeMemoryCardForA11y(idx, card, ownerName)}
              disabled={!canFlip}
              onClick={() => {
                if (canFlip) onFlipCard(idx);
              }}
            >
              {idx + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
