"use client";

import { useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import { FourInARowBoard } from "@/games/four-in-a-row/components/four-in-a-row-board";
import {
  cellIndex,
  COLS,
  describeColumnForA11y,
  getLowestEmptyRow,
  ROWS,
  type FourBoard,
  type FourOutcome,
  type PlayerSeat,
} from "@/games/four-in-a-row/engine";
import { createTabletopMaterials } from "@/lib/3d/materials";

interface FourInARowBoard3DProps {
  board: FourBoard;
  outcome: FourOutcome;
  activeSeat: PlayerSeat;
  lastMoveIndex: number | null;
  disabled?: boolean;
  onSelectColumn: (col: number) => void;
}

/**
 * Playable Three.js r188 3D Four in a Row rack:
 * - InstancedMesh for all 42 holes + separate teal/brass disc InstancedMeshes (low draw calls!)
 * - Sliding ghost preview disc above hovered column
 * - Gravity + double bounce drop animation for newly placed discs
 * - Synchronized sr-only accessible column controls
 */
export function FourInARowBoard3D({
  board,
  outcome,
  activeSeat,
  lastMoveIndex,
  disabled = false,
  onSelectColumn,
}: FourInARowBoard3DProps) {
  const boardRef = useRef(board);
  const outcomeRef = useRef(outcome);
  const seatRef = useRef(activeSeat);
  const disabledRef = useRef(disabled);
  const onSelectRef = useRef(onSelectColumn);

  useEffect(() => {
    boardRef.current = board;
    outcomeRef.current = outcome;
    seatRef.current = activeSeat;
    disabledRef.current = disabled;
    onSelectRef.current = onSelectColumn;
  }, [board, outcome, activeSeat, disabled, onSelectColumn]);

  const buildScene = useCallback(({ scene, camera, container, quality }: SceneBuildContext) => {
    camera.fov = 36;
    camera.position.set(0, 2.35, 8.35);
    camera.lookAt(0, 1.9, 0);
    camera.updateProjectionMatrix();

    scene.add(new THREE.AmbientLight(0xd9dee8, 0.56));
    const keyLight = new THREE.DirectionalLight(0xffe1ba, 2.75);
    keyLight.position.set(4.5, 6.2, 5.2);
    if (quality.enableShadows) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.autoUpdate = false;
      keyLight.shadow.needsUpdate = true;
    }
    scene.add(keyLight);

    const frontFill = new THREE.DirectionalLight(0xdde4ee, 1.15);
    frontFill.position.set(0, 2.6, 7.2);
    scene.add(frontFill);

    const rimLight = new THREE.DirectionalLight(0x4dd0c4, 0.95);
    rimLight.position.set(-4.5, 3, -3.5);
    scene.add(rimLight);

    const mats = createTabletopMaterials();
    const rackGroup = new THREE.Group();
    scene.add(rackGroup);

    const pitch = 0.5;
    const width = COLS * pitch + 0.42;
    const height = ROWS * pitch + 0.38;

    const frame = new THREE.Mesh(new THREE.BoxGeometry(width, height, 0.26), mats.slate);
    frame.position.y = height / 2 + 0.14;
    frame.castShadow = quality.enableShadows;
    frame.receiveShadow = true;
    frame.matrixAutoUpdate = false;
    frame.updateMatrix();
    rackGroup.add(frame);

    const base = new THREE.Mesh(new THREE.BoxGeometry(width + 0.38, 0.18, 0.72), mats.walnut);
    base.position.y = 0.09;
    base.castShadow = quality.enableShadows;
    base.receiveShadow = true;
    base.matrixAutoUpdate = false;
    base.updateMatrix();
    rackGroup.add(base);

    const topTrim = new THREE.Mesh(new THREE.BoxGeometry(width + 0.04, 0.04, 0.28), mats.brass);
    topTrim.position.y = height + 0.16;
    topTrim.matrixAutoUpdate = false;
    topTrim.updateMatrix();
    rackGroup.add(topTrim);

    const colToX = (col: number) => (col - (COLS - 1) / 2) * pitch;
    const rowToY = (row: number) => 0.14 + 0.38 + (ROWS - 1 - row) * pitch;

    // Instanced recessed hole wells (1 draw call)
    const wellGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.28, 22);
    wellGeo.rotateX(Math.PI / 2);
    const wells = new THREE.InstancedMesh(wellGeo, mats.groove, ROWS * COLS);
    const dummy = new THREE.Object3D();
    let wi = 0;
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        dummy.position.set(colToX(c), rowToY(r), 0);
        dummy.updateMatrix();
        wells.setMatrixAt(wi++, dummy.matrix);
      }
    }
    wells.instanceMatrix.needsUpdate = true;
    wells.matrixAutoUpdate = false;
    wells.updateMatrix();
    rackGroup.add(wells);

    // Instanced teal & brass disc pools (max 21 each → 2 draw calls total!)
    // Disable frustum culling and mark DynamicDrawUsage so count growing 0 -> 1 never stays culled.
    const discGeo = new THREE.CylinderGeometry(0.175, 0.175, 0.31, 24);
    discGeo.rotateX(Math.PI / 2);
    const tealDiscs = new THREE.InstancedMesh(discGeo, mats.tealCeramic, 42);
    const brassDiscs = new THREE.InstancedMesh(discGeo, mats.brass, 42);
    tealDiscs.frustumCulled = false;
    brassDiscs.frustumCulled = false;
    tealDiscs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    brassDiscs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    tealDiscs.count = 0;
    brassDiscs.count = 0;
    rackGroup.add(tealDiscs, brassDiscs);

    // Hover ghost disc gliding above top slot
    const ghostDisc = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(
      discGeo,
      mats.tealCeramic,
    );
    ghostDisc.position.set(0, height + 0.42, 0);
    ghostDisc.visible = false;
    rackGroup.add(ghostDisc);

    // Raycast column hit strips (layer 1)
    const hitStrips: THREE.Mesh[] = [];
    const hitGeo = new THREE.PlaneGeometry(pitch, height + 0.8);
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    for (let c = 0; c < COLS; c++) {
      const strip = new THREE.Mesh(hitGeo, hitMat);
      strip.position.set(colToX(c), height / 2 + 0.25, 0.22);
      strip.userData = { col: c };
      strip.layers.enable(1);
      rackGroup.add(strip);
      hitStrips.push(strip);
    }

    // Track per-cell drop animation timestamps
    const cellBornAt = new Map<number, number>();
    let hoveredCol: number | null = null;
    let recoilImpulse = 0;

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();

    const pickCol = (e: PointerEvent): number | null => {
      const rect = container.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(hitStrips, false);
      if (hits.length === 0) return null;
      return (hits[0]?.object.userData as { col: number }).col;
    };

    const onPointerMove = (e: PointerEvent) => {
      const col = pickCol(e);
      hoveredCol = col;
      if (
        col === null ||
        disabledRef.current ||
        outcomeRef.current !== null ||
        getLowestEmptyRow(boardRef.current, col) === null
      ) {
        ghostDisc.visible = false;
        container.style.cursor = "default";
        return;
      }
      ghostDisc.material = seatRef.current === 1 ? mats.tealCeramic : mats.brass;
      ghostDisc.visible = true;
      container.style.cursor = "pointer";
    };

    const onPointerLeave = () => {
      hoveredCol = null;
      ghostDisc.visible = false;
      container.style.cursor = "default";
    };

    const onClick = (e: PointerEvent) => {
      const col = pickCol(e);
      if (
        col === null ||
        disabledRef.current ||
        outcomeRef.current !== null ||
        getLowestEmptyRow(boardRef.current, col) === null
      ) {
        return;
      }
      recoilImpulse = 0.05;
      onSelectRef.current(col);
    };

    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });
    container.addEventListener("click", onClick);

    return {
      onFrame: (elapsed: number) => {
        const curBoard = boardRef.current;
        let tCount = 0;
        let bCount = 0;

        for (let r = 0; r < ROWS; r++) {
          for (let c = 0; c < COLS; c++) {
            const idx = cellIndex(r, c);
            const val = curBoard[idx] ?? null;
            if (val === null) {
              cellBornAt.delete(idx);
              continue;
            }
            if (!cellBornAt.has(idx)) {
              cellBornAt.set(idx, elapsed);
            }
            const born = cellBornAt.get(idx) ?? elapsed;
            const age = Math.max(0, elapsed - born);
            const dropDur = 0.36;
            const t = Math.min(1, age / dropDur);
            const gravityEase = t < 1 ? 1 - Math.pow(1 - t, 3) : 1;
            const bounce = t < 1 ? Math.abs(Math.sin(t * Math.PI * 2.5)) * (1 - t) * 0.14 : 0;
            const targetY = rowToY(r);
            const y = targetY + (1 - gravityEase) * (height + 0.5 - targetY) + bounce;

            dummy.position.set(colToX(c), y, 0.005);
            dummy.scale.set(1, 1, 1);
            dummy.updateMatrix();
            if (val === 1) {
              tealDiscs.setMatrixAt(tCount++, dummy.matrix);
            } else {
              brassDiscs.setMatrixAt(bCount++, dummy.matrix);
            }
          }
        }

        tealDiscs.count = tCount;
        brassDiscs.count = bCount;
        tealDiscs.instanceMatrix.needsUpdate = true;
        brassDiscs.instanceMatrix.needsUpdate = true;

        if (hoveredCol !== null && ghostDisc.visible) {
          ghostDisc.position.x += (colToX(hoveredCol) - ghostDisc.position.x) * 0.25;
          ghostDisc.position.y = height + 0.42 + Math.sin(elapsed * 3.2) * 0.03;
        }

        recoilImpulse *= 0.86;
        rackGroup.position.y = -recoilImpulse;
      },
      dispose: () => {
        container.removeEventListener("pointermove", onPointerMove);
        container.removeEventListener("pointerleave", onPointerLeave);
        container.removeEventListener("click", onClick);
        hitMat.dispose();
        mats.dispose();
      },
    };
  }, []);

  return (
    <div className="relative mx-auto w-full max-w-[430px]">
      <div className="dv-surface aspect-[7/6] w-full overflow-hidden rounded-[var(--radius-xl)] bg-[radial-gradient(circle_at_55%_20%,#201d19_0%,#111419_65%,#0e1013_100%)]">
        <Canvas3DHost
          build={buildScene}
          ariaLabel="3D Four in a Row rack"
          fallback={
            <FourInARowBoard
              board={board}
              outcome={outcome}
              activeSeat={activeSeat}
              lastMoveIndex={lastMoveIndex}
              disabled={disabled}
              onSelectColumn={onSelectColumn}
            />
          }
        />
      </div>

      {/* Synchronized screen-reader & keyboard column buttons */}
      <div role="group" aria-label="Four in a Row column controls" className="sr-only">
        {Array.from({ length: COLS }, (_, col) => {
          const isFull = getLowestEmptyRow(board, col) === null;
          const canPlay = !disabled && outcome === null && !isFull;
          return (
            <button
              key={col}
              type="button"
              aria-label={describeColumnForA11y(board, col)}
              disabled={!canPlay}
              onClick={() => {
                if (canPlay) onSelectColumn(col);
              }}
            >
              Column {col + 1}
            </button>
          );
        })}
      </div>
    </div>
  );
}
