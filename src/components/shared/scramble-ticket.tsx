"use client";

import { useRef } from "react";
import { ensureGsapPlugins, gsap, isMotionReduced, useGSAP } from "@/lib/motion/gsap-client";

interface ScrambleTicketProps {
  value: string;
  className?: string;
}

const TICKET_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/**
 * Machined game-ticket ID/code chip with mechanical ScrambleText decode on mount/change.
 * Falls back instantly to plain text under reduced motion.
 */
export function ScrambleTicket({ value, className }: ScrambleTicketProps) {
  const ref = useRef<HTMLSpanElement>(null);

  useGSAP(
    () => {
      ensureGsapPlugins();
      const el = ref.current;
      if (!el || !value) return;
      if (isMotionReduced()) {
        el.textContent = value;
        return;
      }
      gsap.to(el, {
        duration: 0.58,
        scrambleText: {
          text: value,
          chars: TICKET_CHARS,
          revealDelay: 0.08,
          speed: 0.65,
        },
        ease: "none",
      });
    },
    { dependencies: [value], scope: ref },
  );

  return (
    <span ref={ref} aria-label={value} className={className}>
      {value}
    </span>
  );
}
