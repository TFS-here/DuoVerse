"use client";

import { isMotionReduced } from "@/lib/motion/gsap-client";

export type RenderTier = "high" | "standard" | "fallback";

export interface QualityProfile {
  tier: RenderTier;
  maxDpr: number;
  enableShadows: boolean;
  enableShaders: boolean;
  enableParticles: boolean;
  antialias: boolean;
}

let cachedWebglSupport: boolean | null = null;

export function supportsWebGL(): boolean {
  if (typeof window === "undefined") return false;
  if (cachedWebglSupport !== null) return cachedWebglSupport;
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false });
    cachedWebglSupport = Boolean(gl);
    if (gl && "getExtension" in gl) {
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    cachedWebglSupport = false;
  }
  return cachedWebglSupport;
}

/**
 * Resolves a safe GPU quality profile honoring DuoVerse reduced-motion rules,
 * touch/mobile hardware constraints, and WebGL availability.
 */
export function resolveQualityProfile(): QualityProfile {
  if (typeof window === "undefined" || isMotionReduced() || !supportsWebGL()) {
    return {
      tier: "fallback",
      maxDpr: 1,
      enableShadows: false,
      enableShaders: false,
      enableParticles: false,
      antialias: false,
    };
  }

  const isSmallScreen = window.innerWidth < 768;
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8;
  const cores = navigator.hardwareConcurrency ?? 8;
  const isConstrained = isSmallScreen || memory <= 4 || cores <= 4;

  if (isConstrained) {
    return {
      tier: "standard",
      maxDpr: 1.5,
      enableShadows: false,
      enableShaders: true,
      enableParticles: false,
      antialias: true,
    };
  }

  return {
    tier: "high",
    maxDpr: 2,
    enableShadows: true,
    enableShaders: true,
    enableParticles: true,
    antialias: true,
  };
}
