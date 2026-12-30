import { ViewTransition, type ReactNode } from "react";

interface PageTransitionProps {
  children: ReactNode;
  variant?: "fade" | "directional";
}

/**
 * Declarative React 19 / Next.js 16 ViewTransition wrapper for page views.
 * - "fade": lateral routes (Home, Friends, Messages, Ranks, Settings)
 * - "directional": hierarchical routes (Play → Game detail → Live room)
 * Always uses default="none" on directional maps so Suspense resolves don't double-slide.
 */
export function PageTransition({ children, variant = "fade" }: PageTransitionProps) {
  if (variant === "directional") {
    return (
      <ViewTransition
        enter={{
          "nav-forward": "nav-forward",
          "nav-back": "nav-back",
          default: "dv-vt-fade",
        }}
        exit={{
          "nav-forward": "nav-forward",
          "nav-back": "nav-back",
          default: "dv-vt-fade",
        }}
        default="none"
      >
        {children}
      </ViewTransition>
    );
  }

  return (
    <ViewTransition enter="dv-vt-fade" exit="dv-vt-fade" default="none">
      {children}
    </ViewTransition>
  );
}
