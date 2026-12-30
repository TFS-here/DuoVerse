"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import * as THREE from "three";
import { disposeObjectTree } from "@/lib/3d/dispose";
import { createStudioEnvironment } from "@/lib/3d/environment";
import { resolveQualityProfile, type QualityProfile } from "@/lib/3d/quality";
import { cn } from "@/lib/utils/cn";

export interface SceneBuildContext {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  container: HTMLDivElement;
  canvas: HTMLCanvasElement;
  quality: QualityProfile;
  timer: THREE.Timer;
}

export interface SceneBuildResult {
  onFrame: (elapsedSec: number, deltaSec: number) => void;
  onResize?: (width: number, height: number) => void;
  dispose?: () => void;
}

interface Canvas3DHostProps {
  build: (ctx: SceneBuildContext) => SceneBuildResult;
  fallback: ReactNode;
  className?: string;
  ariaLabel?: string;
  pauseWhenOffscreen?: boolean;
}

/**
 * Unified Three.js r188 lifecycle host:
 * - Auto-selects quality profile (high / standard / fallback)
 * - Uses THREE.Timer + setAnimationLoop + PCFShadowMap + ACESFilmicToneMapping
 * - Attaches procedural PMREM studio environment (0 KB network cost)
 * - Runs renderer.compileAsync() before first frame to avoid shader stalls
 * - Auto-pauses when scrolled offscreen via IntersectionObserver
 * - Full geometry/material/environment disposal + forceContextLoss() on unmount
 */
export function Canvas3DHost({
  build,
  fallback,
  className,
  ariaLabel,
  pauseWhenOffscreen = true,
}: Canvas3DHostProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buildRef = useRef(build);
  useEffect(() => {
    buildRef.current = build;
  }, [build]);

  const [showFallback, setShowFallback] = useState<boolean>(
    () => resolveQualityProfile().tier === "fallback",
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container || showFallback) return;

    const quality = resolveQualityProfile();
    if (quality.tier === "fallback") {
      const id = window.requestAnimationFrame(() => setShowFallback(true));
      return () => window.cancelAnimationFrame(id);
    }

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: quality.antialias,
        alpha: true,
        powerPreference: quality.tier === "high" ? "high-performance" : "default",
      });
    } catch {
      const id = window.requestAnimationFrame(() => setShowFallback(true));
      return () => window.cancelAnimationFrame(id);
    }

    let disposed = false;
    let isVisible = true;

    const width = Math.max(1, container.clientWidth);
    const height = Math.max(1, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, quality.maxDpr));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.shadowMap.enabled = quality.enableShadows;
    renderer.shadowMap.type = THREE.PCFShadowMap;

    const canvas = renderer.domElement;
    canvas.className = "block h-full w-full";
    if (ariaLabel) {
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", ariaLabel);
    } else {
      canvas.setAttribute("aria-hidden", "true");
    }

    container.innerHTML = "";
    container.appendChild(canvas);

    const scene = new THREE.Scene();
    const env = createStudioEnvironment(renderer);
    scene.environment = env.envTexture;
    scene.environmentIntensity = 0.85;

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 60);
    const timer = new THREE.Timer();
    timer.connect(document);

    const built = buildRef.current({
      renderer,
      scene,
      camera,
      container,
      canvas,
      quality,
      timer,
    });

    const resizeObserver = new ResizeObserver(() => {
      if (disposed) return;
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      built.onResize?.(w, h);
    });
    resizeObserver.observe(container);

    const io = pauseWhenOffscreen
      ? new IntersectionObserver(
          (entries) => {
            isVisible = entries.some((entry) => entry.isIntersecting);
          },
          { threshold: 0.01 },
        )
      : null;
    io?.observe(container);

    void renderer
      .compileAsync(scene, camera)
      .catch(() => {})
      .finally(() => {
        if (disposed) return;
        renderer.setAnimationLoop(() => {
          if (disposed || !isVisible) return;
          timer.update();
          built.onFrame(timer.getElapsed(), Math.min(timer.getDelta(), 0.05));
          renderer.render(scene, camera);
        });
      });

    return () => {
      disposed = true;
      renderer.setAnimationLoop(null);
      io?.disconnect();
      resizeObserver.disconnect();
      built.dispose?.();
      timer.dispose();
      env.dispose();
      disposeObjectTree(scene);
      renderer.dispose();
      renderer.forceContextLoss();
    };
  }, [ariaLabel, pauseWhenOffscreen, showFallback]);

  if (showFallback) {
    return <div className={cn("relative h-full w-full", className)}>{fallback}</div>;
  }

  return <div ref={containerRef} className={cn("relative h-full w-full overflow-hidden", className)} />;
}
