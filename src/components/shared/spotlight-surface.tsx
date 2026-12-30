"use client";

import { useRef, type ReactNode } from "react";
import { isFinePointer, isMotionReduced } from "@/lib/motion/gsap-client";
import { useEffect } from "react";
import { cn } from "@/lib/utils/cn";

interface SpotlightSurfaceProps {
  children: ReactNode;
  className?: string;
  color?: string;
}

/**
 * Quiet desk-lamp pointer spotlight rendered via CSS variables + rAF (zero React re-renders).
 * Fine-pointer only; invisible under reduced motion.
 */
export function SpotlightSurface({
  children,
  className,
  color = "rgb(240 164 77 / 0.11)",
}: SpotlightSurfaceProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || isMotionReduced() || !isFinePointer()) return;

    let rafId = 0;
    let nextX = 0;
    let nextY = 0;

    const flush = () => {
      rafId = 0;
      el.style.setProperty("--dv-mx", `${nextX}px`);
      el.style.setProperty("--dv-my", `${nextY}px`);
    };

    const onMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      nextX = e.clientX - rect.left;
      nextY = e.clientY - rect.top;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onEnter = () => el.style.setProperty("--dv-spot-o", "1");
    const onLeave = () => el.style.setProperty("--dv-spot-o", "0");

    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerenter", onEnter, { passive: true });
    el.addEventListener("pointerleave", onLeave, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, []);

  return (
    <div ref={ref} className={cn("relative overflow-hidden", className)}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-300 ease-[var(--ease-out)]"
        style={{
          opacity: "var(--dv-spot-o, 0)",
          background: `radial-gradient(380px circle at var(--dv-mx, 50%) var(--dv-my, 50%), ${color}, transparent 68%)`,
        }}
      />
      {children}
    </div>
  );
}
