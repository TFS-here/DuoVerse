"use client";

import { useEffect, useRef, type HTMLAttributes, type ReactNode } from "react";
import { isFinePointer, isMotionReduced } from "@/lib/motion/gsap-client";
import { cn } from "@/lib/utils/cn";

interface TiltCardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  maxDeg?: number;
}

/**
 * Fine-pointer CSS 3D perspective tilt + subtle specular highlight (0 WebGL contexts).
 * Automatically disabled on touch devices and reduced motion.
 */
export function TiltCard({ children, maxDeg = 5, className, ...rest }: TiltCardProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || isMotionReduced() || !isFinePointer()) return;

    let rafId = 0;
    let rx = 0;
    let ry = 0;
    let gx = 50;
    let gy = 50;

    const flush = () => {
      rafId = 0;
      el.style.transform = `perspective(900px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      el.style.setProperty("--dv-gx", `${gx.toFixed(1)}%`);
      el.style.setProperty("--dv-gy", `${gy.toFixed(1)}%`);
    };

    const onMove = (e: PointerEvent) => {
      const rect = el.getBoundingClientRect();
      const px = (e.clientX - rect.left) / Math.max(1, rect.width);
      const py = (e.clientY - rect.top) / Math.max(1, rect.height);
      ry = (px - 0.5) * maxDeg * 2;
      rx = -(py - 0.5) * maxDeg * 2;
      gx = px * 100;
      gy = py * 100;
      if (!rafId) rafId = window.requestAnimationFrame(flush);
    };

    const onEnter = () => {
      el.style.transition = "transform 120ms cubic-bezier(0.23, 1, 0.32, 1)";
      el.style.setProperty("--dv-glare-o", "1");
    };

    const onLeave = () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      el.style.transition = "transform 340ms cubic-bezier(0.23, 1, 0.32, 1)";
      el.style.transform = "perspective(900px) rotateX(0deg) rotateY(0deg)";
      el.style.setProperty("--dv-glare-o", "0");
    };

    el.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerenter", onEnter, { passive: true });
    el.addEventListener("pointerleave", onLeave, { passive: true });

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerenter", onEnter);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [maxDeg]);

  return (
    <div ref={ref} {...rest} className={cn("relative will-change-transform", className)}>
      {children}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] transition-opacity duration-200"
        style={{
          opacity: "var(--dv-glare-o, 0)",
          background:
            "radial-gradient(280px circle at var(--dv-gx, 50%) var(--dv-gy, 50%), rgb(244 242 236 / 0.09), transparent 65%)",
        }}
      />
    </div>
  );
}
