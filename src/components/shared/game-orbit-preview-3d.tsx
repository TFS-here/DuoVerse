"use client";

import { useCallback } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import { GameArt } from "@/components/shared/game-art";
import {
  buildFourRackMesh,
  buildOPiece,
  buildTabletopCard,
  buildXPiece,
} from "@/lib/3d/geometries";
import { createTabletopMaterials } from "@/lib/3d/materials";
import type { CatalogGameId } from "@/types";
import { cn } from "@/lib/utils/cn";

interface GameOrbitPreview3DProps {
  gameId: CatalogGameId;
  className?: string;
}

/**
 * Interactive damped OrbitControls 3D product preview for `/play/[gameId]`.
 * Zoom is disabled so page scrolling never gets hijacked.
 */
export function GameOrbitPreview3D({ gameId, className }: GameOrbitPreview3DProps) {
  const buildScene = useCallback(
    ({ scene, camera, canvas, quality }: SceneBuildContext) => {
      camera.fov = 34;
      camera.position.set(0.4, 3.6, 5.4);
      camera.updateProjectionMatrix();

      scene.add(new THREE.AmbientLight(0xd9dee8, 0.52));
      const keyLight = new THREE.DirectionalLight(0xffe1ba, 2.75);
      keyLight.position.set(4.5, 6.2, 4.0);
      if (quality.enableShadows) {
        keyLight.castShadow = true;
        keyLight.shadow.mapSize.set(1024, 1024);
        keyLight.shadow.normalBias = 0.02;
        keyLight.shadow.autoUpdate = false;
        keyLight.shadow.needsUpdate = true;
      }
      scene.add(keyLight);

      const frontFill = new THREE.DirectionalLight(0xdde4ee, 0.95);
      frontFill.position.set(0.2, 2.8, 6.4);
      scene.add(frontFill);

      const rimLight = new THREE.DirectionalLight(0x4dd0c4, 0.95);
      rimLight.position.set(-4.5, 2.8, -3.2);
      scene.add(rimLight);

      const controls = new OrbitControls(camera, canvas);
      controls.enableZoom = false;
      controls.enablePan = false;
      controls.enableDamping = true;
      controls.dampingFactor = 0.06;
      controls.minPolarAngle = Math.PI * 0.18;
      controls.maxPolarAngle = Math.PI * 0.46;
      controls.autoRotate = true;
      controls.autoRotateSpeed = 0.7;

      const mats = createTabletopMaterials();
      const stage = new THREE.Group();
      scene.add(stage);

      if (gameId === "four-in-a-row") {
        controls.autoRotateSpeed = 0.35;
        camera.position.set(0.55, 2.25, 7.1);
        controls.target.set(0, 1.38, 0);
        const rack = buildFourRackMesh(mats, { cols: 6, rows: 5, castShadow: quality.enableShadows });
        stage.add(rack);
        const poised = new THREE.Mesh(
          new THREE.CylinderGeometry(0.145, 0.145, 0.24, 24).rotateX(Math.PI / 2),
          mats.brass,
        );
        poised.position.set(0.22, 2.78, 0);
        poised.castShadow = quality.enableShadows;
        stage.add(poised);
      } else if (gameId === "memory-match") {
        camera.position.set(0.2, 3.0, 3.9);
        controls.target.set(0, 0.1, 0);
        const fan = [
          { x: -0.95, y: 0.04, z: 0.25, ry: -0.35, up: false },
          { x: -0.1, y: 0.1, z: -0.1, ry: -0.06, up: true },
          { x: 0.85, y: 0.14, z: 0.2, ry: 0.28, up: true },
        ] as const;
        fan.forEach((f) => {
          const card = buildTabletopCard(mats, f.up, quality.enableShadows);
          card.position.set(f.x, f.y, f.z);
          card.rotation.y = f.ry;
          stage.add(card);
        });
      } else {
        controls.autoRotateSpeed = 0.24;
        camera.position.set(-0.45, 4.95, 6.25);
        controls.target.set(0, 0, 0);
        const base = new THREE.Mesh(new THREE.BoxGeometry(3.3, 0.28, 3.3), mats.slate);
        base.position.y = -0.14;
        base.castShadow = quality.enableShadows;
        base.receiveShadow = true;
        stage.add(base);
        const trim = new THREE.Mesh(new THREE.BoxGeometry(3.38, 0.04, 3.38), mats.brass);
        trim.position.y = -0.28;
        stage.add(trim);
        const tileGeo = new THREE.BoxGeometry(0.92, 0.05, 0.92);
        for (let r = -1; r <= 1; r++) {
          for (let c = -1; c <= 1; c++) {
            const tile = new THREE.Mesh(tileGeo, r === c ? mats.winTile : mats.groove);
            tile.position.set(c * 1.02, 0.005, r * 1.02);
            tile.receiveShadow = true;
            stage.add(tile);
          }
        }
        (
          [
            [-1, -1],
            [0, 0],
            [1, 1],
          ] as Array<[number, number]>
        ).forEach(([c, r]) => {
          const x = buildXPiece(mats.tealCeramic, 0.8, 0.13, 0.135, quality.enableShadows);
          x.position.set(c * 1.02, 0.12, r * 1.02);
          stage.add(x);
        });
        (
          [
            [1, -1],
            [-1, 1],
          ] as Array<[number, number]>
        ).forEach(([c, r]) => {
          const o = buildOPiece(mats.brass, 0.26, 0.085, quality.enableShadows);
          o.position.set(c * 1.02, 0.12, r * 1.02);
          stage.add(o);
        });
      }

      controls.update();

      return {
        onFrame: () => {
          controls.update();
        },
        dispose: () => {
          controls.dispose();
          mats.dispose();
        },
      };
    },
    [gameId],
  );

  return (
    <div
      title="Drag to rotate preview"
      className={cn(
        "relative aspect-[4/3] w-full overflow-hidden bg-[radial-gradient(circle_at_60%_30%,#1e232c_0%,#111419_65%,#0e1013_100%)]",
        className,
      )}
    >
      <Canvas3DHost
        build={buildScene}
        ariaLabel={`Interactive 3D preview of ${gameId}`}
        fallback={<GameArt gameId={gameId} className="h-full" />}
      />
    </div>
  );
}
