"use client";

import { useCallback, useRef } from "react";
import * as THREE from "three";
import { Canvas3DHost, type SceneBuildContext } from "@/components/shared/canvas-3d-host";
import {
  buildFourRackMesh,
  buildOPiece,
  buildTabletopCard,
  buildXPiece,
} from "@/lib/3d/geometries";
import { createTabletopMaterials } from "@/lib/3d/materials";
import { ensureGsapPlugins, gsap, isMotionReduced, useGSAP } from "@/lib/motion/gsap-client";
import { cn } from "@/lib/utils/cn";

interface HeroBoard3DProps {
  className?: string;
}

/**
 * Upgraded Midnight Tabletop 3D Diorama for Landing Hero:
 * - Center: carved obsidian Tic Tac Toe board with corner-to-corner teal × and brass O rings
 * - Back-left: machined vertical Four in a Row rack
 * - Front-right: fanned matte slate & ivory Memory Match cards
 * - Pointer parallax inertia, click wave ripple, and GSAP ScrollTrigger camera orbit scrub
 */
export function HeroBoard3D({ className }: HeroBoard3DProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const scrollProgressRef = useRef(0);

  useGSAP(
    () => {
      ensureGsapPlugins();
      if (isMotionReduced() || !wrapperRef.current) return;
      const proxy = { p: 0 };
      gsap.to(proxy, {
        p: 1,
        ease: "none",
        scrollTrigger: {
          trigger: wrapperRef.current,
          start: "top top",
          end: "bottom+=260 top",
          scrub: 0.75,
        },
        onUpdate: () => {
          scrollProgressRef.current = proxy.p;
        },
      });
    },
    { scope: wrapperRef },
  );

  const buildScene = useCallback(({ scene, camera, container, quality }: SceneBuildContext) => {
    camera.fov = 31;
    camera.position.set(0.0, 6.8, 9.2);
    camera.lookAt(0.0, -0.1, 0.05);
    camera.updateProjectionMatrix();

    // Warm desk-lamp key light + cool teal rim + soft front fill for slate grain
    scene.add(new THREE.AmbientLight(0xd9dee8, 0.48));

    const keyLight = new THREE.DirectionalLight(0xffe1ba, 2.8);
    keyLight.position.set(5, 6.8, 4.2);
    if (quality.enableShadows) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      keyLight.shadow.camera.left = -5.5;
      keyLight.shadow.camera.right = 5.5;
      keyLight.shadow.camera.top = 5.5;
      keyLight.shadow.camera.bottom = -5.5;
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 20;
      keyLight.shadow.normalBias = 0.025;
      keyLight.shadow.bias = -0.0002;
      keyLight.shadow.autoUpdate = false;
      keyLight.shadow.needsUpdate = true;
    }
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdde4ee, 0.72);
    fillLight.position.set(-1.5, 3.8, 6.5);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x4dd0c4, 1.0);
    rimLight.position.set(-5.2, 3.2, -3.5);
    scene.add(rimLight);

    const mats = createTabletopMaterials();
    const diorama = new THREE.Group();
    diorama.rotation.set(0.06, -0.14, 0);
    scene.add(diorama);

    // Contact shadow plane (keeps standard/mobile tier crisp without dynamic shadow maps)
    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 6.4),
      new THREE.MeshBasicMaterial({
        map: mats.contactShadowTexture,
        transparent: true,
        depthWrite: false,
        opacity: 0.65,
      }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.position.y = -0.38;
    shadowPlane.matrixAutoUpdate = false;
    shadowPlane.updateMatrix();
    diorama.add(shadowPlane);

    // 1. Center: Obsidian Tic Tac Toe slab
    const tttGroup = new THREE.Group();
    const base = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.3, 3.45), mats.slate);
    base.position.y = -0.15;
    base.castShadow = quality.enableShadows;
    base.receiveShadow = true;
    base.matrixAutoUpdate = false;
    base.updateMatrix();
    tttGroup.add(base);

    const trim = new THREE.Mesh(new THREE.BoxGeometry(3.52, 0.04, 3.52), mats.brass);
    trim.position.y = -0.3;
    trim.matrixAutoUpdate = false;
    trim.updateMatrix();
    tttGroup.add(trim);

    const spacing = 1.06;
    const tileGeo = new THREE.BoxGeometry(0.95, 0.055, 0.95);
    for (let r = -1; r <= 1; r++) {
      for (let c = -1; c <= 1; c++) {
        const tile = new THREE.Mesh(tileGeo, r === c ? mats.winTile : mats.groove);
        tile.position.set(c * spacing, 0.005, r * spacing);
        tile.receiveShadow = true;
        tile.matrixAutoUpdate = false;
        tile.updateMatrix();
        tttGroup.add(tile);
      }
    }

    const pieceTargets: Array<{ obj: THREE.Object3D; baseY: number; phase: number }> = [];
    (
      [
        [-1, -1],
        [0, 0],
        [1, 1],
      ] as Array<[number, number]>
    ).forEach(([c, r], idx) => {
      const piece = buildXPiece(mats.tealCeramic, 0.84, 0.13, 0.135, quality.enableShadows);
      piece.position.set(c * spacing, 0.125, r * spacing);
      tttGroup.add(piece);
      pieceTargets.push({ obj: piece, baseY: 0.125, phase: idx * 0.45 });
    });

    (
      [
        [1, -1],
        [-1, 1],
      ] as Array<[number, number]>
    ).forEach(([c, r], idx) => {
      const ring = buildOPiece(mats.brass, 0.28, 0.09, quality.enableShadows);
      ring.position.set(c * spacing, 0.125, r * spacing);
      tttGroup.add(ring);
      pieceTargets.push({ obj: ring, baseY: 0.125, phase: (idx + 3) * 0.45 });
    });
    diorama.add(tttGroup);

    // 2. Back-left: Mini vertical machined Four in a Row rack
    const rack = buildFourRackMesh(mats, {
      cols: 4,
      rows: 3,
      castShadow: quality.enableShadows,
    });
    rack.position.set(-2.55, -0.35, -1.95);
    rack.rotation.y = 0.36;
    rack.scale.setScalar(0.86);
    diorama.add(rack);

    // 3. Front-right: Fanned Memory Match cards (clear of slab corner)
    const cardA = buildTabletopCard(mats, false, quality.enableShadows);
    cardA.position.set(2.52, -0.32, 1.55);
    cardA.rotation.y = -0.28;
    diorama.add(cardA);

    const cardB = buildTabletopCard(mats, true, quality.enableShadows);
    cardB.position.set(3.02, -0.24, 1.32);
    cardB.rotation.set(0, 0.18, 0.04);
    diorama.add(cardB);
    pieceTargets.push({ obj: cardB, baseY: -0.24, phase: 2.2 });

    // Subtle floating brass ambient motes (high tier only)
    let motes: THREE.Points | null = null;
    if (quality.enableParticles) {
      const count = 18;
      const positions = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        positions[i * 3] = Math.sin(i * 12.7) * 3.4;
        positions[i * 3 + 1] = 0.25 + ((i * 0.37) % 2.4);
        positions[i * 3 + 2] = Math.cos(i * 9.3) * 2.8;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        color: 0xf0a44d,
        size: 0.048,
        transparent: true,
        opacity: 0.44,
        sizeAttenuation: true,
      });
      motes = new THREE.Points(geo, mat);
      scene.add(motes);
    }

    let targetRotX = 0.06;
    let targetRotY = -0.14;
    let waveStart = -10;
    let lastElapsed = 0;

    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const nx = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
      const ny = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;
      targetRotY = -0.14 + nx * 0.22;
      targetRotX = 0.06 + ny * 0.12;
    };

    const onPointerLeave = () => {
      targetRotX = 0.06;
      targetRotY = -0.14;
    };

    const onPointerDown = () => {
      waveStart = lastElapsed;
    };

    container.addEventListener("pointermove", onPointerMove, { passive: true });
    container.addEventListener("pointerleave", onPointerLeave, { passive: true });
    container.addEventListener("pointerdown", onPointerDown, { passive: true });

    return {
      onFrame: (elapsed: number) => {
        lastElapsed = elapsed;
        const s = scrollProgressRef.current;

        // Scroll-driven subtle camera elevation & arc
        const camY = 6.8 + s * 1.4;
        const camZ = 9.2 - s * 1.1;
        const camX = 0.0 - s * 1.1;
        camera.position.x += (camX - camera.position.x) * 0.08;
        camera.position.y += (camY - camera.position.y) * 0.08;
        camera.position.z += (camZ - camera.position.z) * 0.08;
        camera.lookAt(0.0, -0.1, 0.05);

        const idleY = Math.sin(elapsed * 0.45) * 0.055;
        const idleX = Math.cos(elapsed * 0.32) * 0.02;
        diorama.rotation.y += (targetRotY + idleY - diorama.rotation.y) * 0.06;
        diorama.rotation.x += (targetRotX + idleX - diorama.rotation.x) * 0.06;
        diorama.position.y = Math.sin(elapsed * 0.72) * 0.04;

        const waveAge = elapsed - waveStart;
        for (const item of pieceTargets) {
          let lift = 0;
          if (waveAge >= 0 && waveAge < 1.25) {
            const local = Math.max(0, waveAge - item.phase * 0.16);
            if (local < 0.65) {
              lift = Math.sin((local / 0.65) * Math.PI) * 0.34;
            }
          }
          item.obj.position.y = item.baseY + lift;
        }

        if (motes) motes.rotation.y = elapsed * 0.032;
      },
      dispose: () => {
        container.removeEventListener("pointermove", onPointerMove);
        container.removeEventListener("pointerleave", onPointerLeave);
        container.removeEventListener("pointerdown", onPointerDown);
        mats.dispose();
      },
    };
  }, []);

  return (
    <div ref={wrapperRef} className={cn("relative h-full w-full", className)}>
      <Canvas3DHost
        build={buildScene}
        ariaLabel="Interactive 3D tabletop diorama with Tic Tac Toe, Four in a Row rack, and Memory Match cards"
        fallback={
          <div className="relative h-full w-full overflow-hidden bg-bg-base">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/art/game-tic-tac-toe.jpg"
              alt="Carved obsidian slate Tic Tac Toe board with teal X and brass O tokens"
              className="block h-full w-full object-cover object-center"
            />
          </div>
        }
      />
    </div>
  );
}
