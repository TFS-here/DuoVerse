"use client";

import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { Flip } from "gsap/Flip";
import { ScrambleTextPlugin } from "gsap/ScrambleTextPlugin";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { SplitText } from "gsap/SplitText";

let registered = false;

/**
 * Registers all client-side GSAP plugins once (all included free in gsap 3.13+).
 * Safe to call inside client components / effects; never executes during SSR.
 */
export function ensureGsapPlugins(): void {
  if (registered || typeof window === "undefined") return;
  gsap.registerPlugin(useGSAP, ScrollTrigger, Flip, SplitText, ScrambleTextPlugin);
  registered = true;
}

/**
 * Checks DuoVerse's explicit `data-reduce-motion` attribute first, then OS preference.
 * Supports live checks inside GSAP / Three.js callbacks.
 */
export function isMotionReduced(): boolean {
  if (typeof window === "undefined") return true;
  const setting = document.documentElement.dataset.reduceMotion;
  if (setting === "on") return true;
  if (setting === "off") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function isFinePointer(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

export { gsap, useGSAP, ScrollTrigger, Flip, SplitText, ScrambleTextPlugin };
