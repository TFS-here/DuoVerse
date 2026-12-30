"use client";

import { useCallback } from "react";
import * as THREE from "three";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import { Logo } from "@/components/shared/logo";
import { createDuoFresnelRingMaterial } from "@/lib/3d/shaders";

interface DuoMedallion3DProps {
  streakDays: number;
  size?: number;
}

/**
 * Compact 3D interlocking Duo rings medallion (teal-ceramic + warm-rose alloy).
 * Uses custom GLSL Fresnel sheen scaled subtly by the active Duo streak.
 */
export function DuoMedallion3D({ streakDays, size = 84 }: DuoMedallion3DProps) {
  const streakFactor = Math.min(1, Math.max(0, streakDays / 30));

  const buildScene = useCallback(
    ({ scene, camera }: SceneBuildContext) => {
      camera.fov = 34;
      camera.position.set(0, 0.2, 4.1);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      const group = new THREE.Group();
      scene.add(group);

      const geo = new THREE.TorusGeometry(0.76, 0.19, 24, 52);
      const tealMat = createDuoFresnelRingMaterial(0x4dd0c4, 0xf4f2ec, streakFactor);
      const roseMat = createDuoFresnelRingMaterial(0xee8a8e, 0xf0a44d, streakFactor);

      const left = new THREE.Mesh(geo, tealMat);
      left.position.x = -0.4;
      left.rotation.y = 0.28;

      const right = new THREE.Mesh(geo, roseMat);
      right.position.x = 0.4;
      right.rotation.y = -0.28;
      right.rotation.x = 0.85;

      group.add(left, right);

      return {
        onFrame: (elapsed: number) => {
          const speed = 0.3 + streakFactor * 0.2;
          group.rotation.y = 0.4 + elapsed * speed;
          group.rotation.x = Math.sin(elapsed * 0.6) * 0.16 + 0.18;
        },
        dispose: () => {
          geo.dispose();
          tealMat.dispose();
          roseMat.dispose();
        },
      };
    },
    [streakFactor],
  );

  return (
    <div style={{ width: `${size}px`, height: `${size}px` }} className="shrink-0">
      <Canvas3DHost
        build={buildScene}
        ariaLabel="3D interlocking Duo rings medallion"
        fallback={
          <div className="grid h-full w-full place-items-center">
            <Logo size={Math.round(size * 0.72)} />
          </div>
        }
      />
    </div>
  );
}
