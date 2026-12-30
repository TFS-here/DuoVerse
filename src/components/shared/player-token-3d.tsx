"use client";

import { useCallback } from "react";
import * as THREE from "three";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import { createDuoFresnelRingMaterial } from "@/lib/3d/shaders";

interface PlayerToken3DProps {
  outfitColor: string;
  size?: number;
}

/**
 * Extruded machined 3D player medallion coin colored from the user's existing avatar outfit.
 */
export function PlayerToken3D({ outfitColor, size = 56 }: PlayerToken3DProps) {
  const buildScene = useCallback(
    ({ scene, camera }: SceneBuildContext) => {
      camera.fov = 34;
      camera.position.set(0, 0.2, 3.3);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      const coinGroup = new THREE.Group();
      scene.add(coinGroup);

      const rimGeo = new THREE.CylinderGeometry(0.95, 0.95, 0.22, 42);
      rimGeo.rotateX(Math.PI / 2);
      const rimMat = new THREE.MeshStandardMaterial({
        color: 0xf0a44d,
        metalness: 0.85,
        roughness: 0.24,
      });
      const rim = new THREE.Mesh(rimGeo, rimMat);
      coinGroup.add(rim);

      const parsed = new THREE.Color(outfitColor || "#4DD0C4").getHex();
      const faceGeo = new THREE.CylinderGeometry(0.76, 0.76, 0.25, 36);
      faceGeo.rotateX(Math.PI / 2);
      const faceMat = createDuoFresnelRingMaterial(parsed, 0xf4f2ec, 0.35);
      const face = new THREE.Mesh(faceGeo, faceMat);
      coinGroup.add(face);

      return {
        onFrame: (elapsed: number) => {
          coinGroup.rotation.y = elapsed * 0.55;
          coinGroup.rotation.x = Math.sin(elapsed * 0.7) * 0.14;
        },
        dispose: () => {
          rimGeo.dispose();
          rimMat.dispose();
          faceGeo.dispose();
          faceMat.dispose();
        },
      };
    },
    [outfitColor],
  );

  return (
    <div style={{ width: `${size}px`, height: `${size}px` }} className="shrink-0">
      <Canvas3DHost
        build={buildScene}
        ariaLabel="3D player token medallion"
        fallback={
          <span
            className="block h-full w-full rounded-full border-2 border-primary"
            style={{ backgroundColor: outfitColor || "#4DD0C4" }}
          />
        }
      />
    </div>
  );
}
