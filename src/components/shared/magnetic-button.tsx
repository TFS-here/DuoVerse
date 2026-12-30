"use client";

import { useRef, type ReactNode } from "react";
import { ensureGsapPlugins, gsap, isFinePointer, isMotionReduced, useGSAP } from "@/lib/motion/gsap-client";

interface MagneticButtonProps {
  children: ReactNode;
  strength?: number;
  className?: string;
}

/**
 * Fine-pointer magnetic cursor wrapper using GSAP quickTo (zero React re-renders).
 * Automatically disabled on touch devices and reduced motion.
 */
export function MagneticButton({ children, strength = 0.24, className }: MagneticButtonProps) {
  const ref = useRef<HTMLDivElement>(null);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const el = ref.current;
      if (!el || isMotionReduced() || !isFinePointer()) return;

      const xTo = gsap.quickTo(el, "x", { duration: 0.4, ease: "power3.out" });
      const yTo = gsap.quickTo(el, "y", { duration: 0.4, ease: "power3.out" });

      const onMove = (e: PointerEvent) => {
        const rect = el.getBoundingClientRect();
        const relX = e.clientX - (rect.left + rect.width / 2);
        const relY = e.clientY - (rect.top + rect.height / 2);
        xTo(relX * strength);
        yTo(relY * strength);
      };

      const onLeave = () => {
        xTo(0);
        yTo(0);
      };

      el.addEventListener("pointermove", onMove, { passive: true });
      el.addEventListener("pointerleave", onLeave, { passive: true });

      return () => {
        el.removeEventListener("pointermove", onMove);
        el.removeEventListener("pointerleave", onLeave);
      };
    },
    { scope: ref },
  );

  return (
    <div ref={ref} className={className ?? "inline-flex"}>
      {children}
    </div>
  );
}
