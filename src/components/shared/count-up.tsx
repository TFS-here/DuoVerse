"use client";

import { useRef } from "react";
import { ensureGsapPlugins, gsap, isMotionReduced, useGSAP } from "@/lib/motion/gsap-client";

interface CountUpProps {
  value: number;
  className?: string;
  duration?: number;
}

/**
 * Tabular-nums GSAP counter roll-in triggered once when scrolled into view.
 * Immediately displays the final value under reduced motion.
 */
export function CountUp({ value, className, duration = 0.65 }: CountUpProps) {
  const ref = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const el = ref.current;
      if (!el) return;
      if (isMotionReduced() || value <= 0) {
        el.textContent = String(value);
        return;
      }
      const proxy = { n: 0 };
      gsap.to(proxy, {
        n: value,
        duration,
        ease: "power3.out",
        snap: { n: 1 },
        scrollTrigger: {
          trigger: el,
          start: "top 95%",
          once: true,
        },
        onUpdate: () => {
          el.textContent = String(Math.round(proxy.n));
        },
      });
    },
    { dependencies: [value], scope: ref },
  );

  return (
    <span ref={ref} className={className}>
      {value}
    </span>
  );
}
