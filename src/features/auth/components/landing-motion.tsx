"use client";

import { useRef, type ReactNode } from "react";
import {
  ensureGsapPlugins,
  gsap,
  isMotionReduced,
  ScrollTrigger,
  SplitText,
  useGSAP,
} from "@/lib/motion/gsap-client";

interface LandingMotionProps {
  children: ReactNode;
}

/**
 * Orchestrates LandingView's GSAP entrance timeline:
 * - SplitText masked line-rise on `[data-hero-title]` (autoSplit + fonts ready safe)
 * - Overlapping rise on `[data-hero-copy]` and `[data-hero-actions]`
 * - ScrollTrigger.batch reveal on `[data-reveal]` cards and editorial pillars
 * Falls back cleanly to calm opacity fades under reduced motion.
 */
export function LandingMotion({ children }: LandingMotionProps) {
  const scopeRef = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const root = scopeRef.current;
      if (!root) return;

      const reduced = isMotionReduced();
      const heroTitle = root.querySelector<HTMLElement>("[data-hero-title]");
      const heroCopy = root.querySelectorAll<HTMLElement>("[data-hero-copy]");
      const heroActions = root.querySelectorAll<HTMLElement>("[data-hero-actions]");
      const reveals = root.querySelectorAll<HTMLElement>("[data-reveal]");

      if (reduced) {
        gsap.set([heroCopy, heroActions, reveals], { opacity: 1, y: 0, clearProps: "transform" });
        return;
      }

      // SplitText masked line reveal for the primary headline (no text-wrap: balance conflict)
      let splitInstance: SplitText | null = null;
      if (heroTitle) {
        splitInstance = SplitText.create(heroTitle, {
          type: "lines",
          mask: "lines",
          autoSplit: true,
          onSplit(self) {
            return gsap.from(self.lines, {
              yPercent: 108,
              opacity: 0,
              duration: 0.68,
              stagger: 0.08,
              ease: "power4.out",
              clearProps: "transform",
            });
          },
        });
      }

      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.from(heroCopy, {
        y: 16,
        opacity: 0,
        duration: 0.52,
        clearProps: "transform",
      }, 0.14).from(heroActions, {
        y: 12,
        opacity: 0,
        duration: 0.48,
        clearProps: "transform",
      }, 0.24);

      if (reveals.length > 0) {
        gsap.set(reveals, { opacity: 0, y: 20 });
        ScrollTrigger.batch(reveals, {
          start: "top 88%",
          once: true,
          onEnter: (batch) => {
            gsap.to(batch, {
              opacity: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.075,
              ease: "power3.out",
              overwrite: true,
              clearProps: "transform",
            });
          },
        });
      }

      return () => {
        splitInstance?.revert();
      };
    },
    { scope: scopeRef },
  );

  return <div ref={scopeRef}>{children}</div>;
}
