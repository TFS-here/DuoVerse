"use client";

import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import {
  BOARD_SIZE,
  describeCellForA11y,
  type PlayerSeat,
  type TicTacToeBoard as TttBoard,
  type TicTacToeOutcome,
} from "@/games/tic-tac-toe/engine";
import { TicTacToeBoard } from "@/games/tic-tac-toe/components/tic-tac-toe-board";
import { buildOPiece, buildXPiece } from "@/lib/3d/geometries";
import { createTabletopMaterials } from "@/lib/3d/materials";
import { createWinRippleMaterial } from "@/lib/3d/shaders";

interface TicTacToeBoard3DProps {
  board: TttBoard;
  outcome: TicTacToeOutcome;
  activeSeat: PlayerSeat;
  disabled?: boolean;
  onSelectCell: (index: number) => void;
}

/**
 * Playable Three.js r188 3D Tic Tac Toe board with:
 * - Dedicated raycast layer 1 for crisp cell picking
 * - Animated piece drop settle bounce
 * - GLSL Win Ripple shader expanding on victory
 * - Synchronized sr-only semantic grid for keyboard & screen-reader parity
 */
export function TicTacToeBoard3D({
  board,
  outcome,
  activeSeat,
  disabled = false,
  onSelectCell,
}: TicTacToeBoard3DProps) {
  const boardRef = useRef(board);
  const outcomeRef = useRef(outcome);
  const seatRef = useRef(activeSeat);
  const disabledRef = useRef(disabled);
  const onSelectRef = useRef(onSelectCell);

  useEffect(() => {
    boardRef.current = board;
    outcomeRef.current = outcome;
    seatRef.current = activeSeat;
    disabledRef.current = disabled;
    onSelectRef.current = onSelectCell;
  }, [board, outcome, activeSeat, disabled, onSelectCell]);

  const buildScene = useCallback(({ scene, camera, container, quality }: SceneBuildContext) => {
    camera.fov = 34;
    camera.position.set(0, 5.2, 4.9);
    camera.lookAt(0, -0.05, 0);
    camera.updateProjectionMatrix();

    scene.add(new THREE.AmbientLight(0xd9dee8, 0.42));
    const keyLight = new THREE.DirectionalLight(0xffe1ba, 2.75);
    keyLight.position.set(4.5, 6.8, 3.8);
    if (quality.enableShadows) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -4;
      keyLight.shadow.camera.right = 4;
      keyLight.shadow.camera.top = 4;
      keyLight.shadow.camera.bottom = -4;
      keyLight.shadow.normalBias = 0.025;
      keyLight.shadow.autoUpdate = false;
      keyLight.shadow.needsUpdate = true;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x4dd0c4, 0.9);
    rimLight.position.set(-4.5, 3, -3.5);
    scene.add(rimLight);

    const mats = createTabletopMaterials();
    const root = new THREE.Group();
    scene.add(root);

    const base = new THREE.Mesh(new THREE.BoxGeometry(3.7, 0.3, 3.7), mats.slate);
    base.position.y = -0.15;
    base.receiveShadow = true;
    base.castShadow = quality.enableShadows;
    base.matrixAutoUpdate = false;
    base.updateMatrix();
    root.add(base);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.78, 0.04, 3.78), mats.brass);
    trim.position.y = -0.3;
    trim.matrixAutoUpdate = false;
    trim.updateMatrix();
    root.add(trim);

    const spacing = 1.14;
    const tileMeshes: THREE.Mesh[] = [];
    const hitPlanes: THREE.Mesh[] = [];
    const tileGeo = new THREE.BoxGeometry(1.02, 0.06, 1.02);
    const hitGeo = new THREE.PlaneGeometry(1.06, 1.06);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });

    for (let i = 0; i < BOARD_SIZE; i++) {
      const r = Math.floor(i / 3) - 1;
      const c = (i % 3) - 1;

      const tile = new THREE.Mesh(tileGeo, mats.groove);
      tile.position.set(c * spacing, 0.005, r * spacing);
      tile.receiveShadow = true;
      tile.matrixAutoUpdate = false;
      tile.updateMatrix();
      root.add(tile);
      tileMeshes.push(tile);

      const hit = new THREE.Mesh(hitGeo, hitMat);
      hit.rotation.x = -Math.PI / 2;
      hit.position.set(c * spacing, 0.06, r * spacing);
      hit.userData = { index: i };
      hit.layers.enable(1);
      root.add(hit);
      hitPlanes.push(hit);
    }

    // Win ripple GLSL overlay plane
    const rippleMat = createWinRippleMaterial(0xf0a44d);
    const ripplePlane = new THREE.Mesh(new THREE.PlaneGeometry(3.65, 3.65), rippleMat);
    ripplePlane.rotation.x = -Math.PI / 2;
    ripplePlane.position.y = 0.05;
    root.add(ripplePlane);

    // Subtle hover indicator plate
    const hoverMat = new THREE.MeshBasicMaterial({
      color: 0x4dd0c4,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    });
    const hoverPlate = new THREE.Mesh(new THREE.PlaneGeometry(0.98, 0.98), hoverMat);
    hoverPlate.rotation.x = -Math.PI / 2;
    hoverPlate.position.y = 0.042;
    hoverPlate.visible = false;
    root.add(hoverPlate);

    const pieceSlots: Array<{ obj: THREE.Object3D; seat: PlayerSeat; bornAt: number } | null> =
      Array.from({ length: BOARD_SIZE }, () => null);
    let winStartedAt: number | null = null;
    let lastWinLineKey = "";

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let hoveredIndex: number | null = null;

    const pickCell = (e: PointerEvent): number | null => {
      const rect = container.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitPlanes, false);
      if (hits.length === 0) return null;
      return (hits[0]?.object.userData as { index: number }).index;
    };

    const onPointerMove = (e: PointerEvent) => {
      const idx = pickCell(e);
      hoveredIndex = idx;
      if (
        idx === null ||
        disabledRef.current ||
        outcomeRef.current !== null ||
        boardRef.current[idx] !== null
      ) {
        hoverPlate.visible = false;
        container.style.cursor = "default";
        return;
      }
      const r = Math.floor(idx / 3) - 1;
      const c = (idx % 3) - 1;
      hoverPlate.position.set(c * spacing, 0.042, r * spacing);
      hoverMat.color.setHex(seatRef.current === 1 ? 0x4dd0c4 : 0xf0a44d);
      hoverPlate.visible = true;
      container.style.cursor = "pointer";
    };

    const onPointerLeave = () => {
      hoveredIndex = null;
      hoverPlate.visible = false;
      container.style.cursor = "default";
    };

    const onClick = (e: PointerEvent) => {
      const idx = pickCell(e);
      if (
        idx === null ||
        disabledRef.current ||
        outcomeRef.current !== null ||
        boardRef.current[idx] !== null
      ) {
        return;
      }
      onSelectRef.current(idx);
    };

    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });
    container.addEventListener("click", onClick);

    return {
      onFrame: (elapsed: number) => {
        const curBoard = boardRef.current;
        const curOutcome = outcomeRef.current;
        const winLine = curOutcome?.type === "win" ? curOutcome.line : null;

        // Reconcile placed pieces with latest board snapshot
        for (let i = 0; i < BOARD_SIZE; i++) {
          const seat = curBoard[i] ?? null;
          const existing = pieceSlots[i];
          if (seat === null && existing) {
            root.remove(existing.obj);
            pieceSlots[i] = null;
            if (quality.enableShadows) keyLight.shadow.needsUpdate = true;
          } else if (seat !== null && (!existing || existing.seat !== seat)) {
            if (existing) root.remove(existing.obj);
            const r = Math.floor(i / 3) - 1;
            const c = (i % 3) - 1;
            const obj =
              seat === 1
                ? buildXPiece(mats.tealCeramic, 0.84, 0.14, 0.17, quality.enableShadows)
                : buildOPiece(mats.brass, 0.3, 0.095, quality.enableShadows);
            obj.position.set(c * spacing, 0.9, r * spacing);
            root.add(obj);
            pieceSlots[i] = { obj, seat, bornAt: elapsed };
            if (quality.enableShadows) keyLight.shadow.needsUpdate = true;
          }

          // Animate physical drop settle bounce
          const slot = pieceSlots[i];
          if (slot) {
            const t = Math.min(1, (elapsed - slot.bornAt) / 0.34);
            const easeOut = 1 - Math.pow(1 - t, 3);
            const bounce = t < 1 ? Math.sin(t * Math.PI * 2.2) * (1 - t) * 0.09 : 0;
            slot.obj.position.y = 0.13 + (1 - easeOut) * 0.72 + Math.abs(bounce);
          }

          // Highlight winning tiles
          const tile = tileMeshes[i];
          if (tile) {
            const isWin = Boolean(winLine && winLine.includes(i));
            const targetMat = isWin ? mats.winTile : mats.groove;
            if (tile.material !== targetMat) tile.material = targetMat;
          }
        }

        // Trigger win ripple shader once per win line
        const uOrigin = rippleMat.uniforms.uOrigin;
        const uColor = rippleMat.uniforms.uColor;
        const uProgress = rippleMat.uniforms.uProgress;
        const winKey = winLine ? winLine.join(",") : "";
        if (winKey && winKey !== lastWinLineKey) {
          lastWinLineKey = winKey;
          winStartedAt = elapsed;
          const midIdx = winLine?.[1] ?? 4;
          const mr = Math.floor(midIdx / 3);
          const mc = midIdx % 3;
          uOrigin?.value.set(0.2 + mc * 0.3, 0.2 + mr * 0.3);
          uColor?.value.setHex(
            curOutcome?.type === "win" && curOutcome.winner === 1 ? 0x4dd0c4 : 0xf0a44d,
          );
        } else if (!winKey) {
          lastWinLineKey = "";
          winStartedAt = null;
          if (uProgress) uProgress.value = 0;
        }

        if (winStartedAt !== null && uProgress) {
          const p = Math.min(1, (elapsed - winStartedAt) / 1.15);
          uProgress.value = p;
        }

        // Subtle seat-angle sway
        const seatTargetX = seatRef.current === 1 ? -0.18 : 0.18;
        camera.position.x += (seatTargetX - camera.position.x) * 0.04;
        camera.lookAt(0, -0.05, 0);

        if (hoveredIndex !== null && (disabledRef.current || curOutcome !== null)) {
          hoverPlate.visible = false;
        }
      },
      dispose: () => {
        container.removeEventListener("pointermove", onPointerMove);
        container.removeEventListener("pointerleave", onPointerLeave);
        container.removeEventListener("click", onClick);
        hitMat.dispose();
        hoverMat.dispose();
        rippleMat.dispose();
        mats.dispose();
      },
    };
  }, []);

  return (
    <div className="relative mx-auto w-full max-w-[390px]">
      <div className="dv-surface aspect-square w-full overflow-hidden rounded-[var(--radius-xl)] bg-[radial-gradient(circle_at_55%_25%,#1e232c_0%,#111419_65%,#0e1013_100%)]">
        <Canvas3DHost
          build={buildScene}
          ariaLabel="3D Tic Tac Toe board"
          fallback={
            <TicTacToeBoard
              board={board}
              outcome={outcome}
              activeSeat={activeSeat}
              disabled={disabled}
              onSelectCell={onSelectCell}
            />
          }
        />
      </div>

      {/* Synchronized screen-reader & keyboard grid */}
      <div role="grid" aria-label="Tic Tac Toe board controls" className="sr-only">
        {Array.from({ length: BOARD_SIZE }, (_, idx) => {
          const cell = board[idx] ?? null;
          const canPlay = !disabled && outcome === null && cell === null;
          return (
            <button
              key={idx}
              type="button"
              role="gridcell"
              aria-label={describeCellForA11y(idx, cell)}
              disabled={!canPlay}
              onClick={() => {
                if (canPlay) onSelectCell(idx);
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
