"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { cn } from "@/lib/utils/cn";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;
export const DialogPortal = DialogPrimitive.Portal;

export const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      "dv-overlay fixed inset-0 z-[var(--z-modal)] bg-[var(--scrim)] backdrop-blur-[2px]",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

export interface ResponsiveDialogContentProps
  extends React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> {
  showCloseButton?: boolean;
}

/**
 * Responsive modal / sheet with GPU-composited open & exit animations + native swipe-to-dismiss on mobile:
 * - Mobile (<640px): bottom sheet sliding in with --ease-drawer, frosted glass, safe-area inset, 1:1 drag handle
 * - Tablet/Desktop (>=640px): centered 480px dialog scaling from 0.96 → 1
 */
export const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  ResponsiveDialogContentProps
>(({ className, children, showCloseButton = true, ...props }, ref) => {
  const innerRef = React.useRef<HTMLDivElement | null>(null);
  const closeRef = React.useRef<HTMLButtonElement | null>(null);
  const dragRef = React.useRef<{
    active: boolean;
    pointerId: number;
    startY: number;
    lastY: number;
    lastTime: number;
    velocity: number;
  }>({ active: false, pointerId: -1, startY: 0, lastY: 0, lastTime: 0, velocity: 0 });

  const setMergedRef = React.useCallback(
    (node: HTMLDivElement | null) => {
      innerRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  const onHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (window.matchMedia("(min-width: 640px)").matches) return;
    const el = innerRef.current;
    if (!el) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    el.style.transition = "none";
    dragRef.current = {
      active: true,
      pointerId: e.pointerId,
      startY: e.clientY,
      lastY: e.clientY,
      lastTime: performance.now(),
      velocity: 0,
    };
  };

  const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const el = innerRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId || !el) return;
    const dy = e.clientY - drag.startY;
    const now = performance.now();
    const dt = Math.max(now - drag.lastTime, 8);
    drag.velocity = ((e.clientY - drag.lastY) / dt) * 1000;
    drag.lastY = e.clientY;
    drag.lastTime = now;
    // Rubber-band slightly if dragged upward; track 1:1 downward
    const offset = dy >= 0 ? dy : (dy * 0.22);
    el.style.transform = `translate3d(0, ${offset}px, 0)`;
  };

  const finishHandleDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    const el = innerRef.current;
    if (!drag.active || drag.pointerId !== e.pointerId || !el) return;
    drag.active = false;
    const dy = e.clientY - drag.startY;
    const rested = performance.now() - drag.lastTime > 50;
    const velocity = cancelled || rested ? 0 : drag.velocity;
    const flickedBack = velocity < -200;
    const shouldDismiss = !cancelled && !flickedBack && (dy > 110 || velocity > 520);

    if (shouldDismiss) {
      el.style.transition = "transform 220ms cubic-bezier(0.32, 0.72, 0, 1)";
      el.style.transform = "translate3d(0, 100%, 0)";
      window.setTimeout(() => closeRef.current?.click(), 180);
    } else {
      el.style.transition = "transform 360ms cubic-bezier(0.32, 0.72, 0, 1)";
      el.style.transform = "translate3d(0, 0, 0)";
      window.setTimeout(() => {
        if (innerRef.current && !dragRef.current.active) {
          innerRef.current.style.transition = "";
          innerRef.current.style.transform = "";
        }
      }, 370);
    }
  };

  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        ref={setMergedRef}
        className={cn(
          "dv-dialog dv-scroll-y fixed inset-x-0 bottom-0 z-[var(--z-modal)] max-h-[90dvh] w-full overflow-y-auto",
          "rounded-t-[var(--radius-xl)] bg-bg-overlay/96 p-6 pb-[max(20px,env(safe-area-inset-bottom))] text-text-primary shadow-overlay-panel backdrop-blur-xl",
          "sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[480px] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[var(--radius-xl)] sm:pb-6",
          "border border-[rgb(244_242_236_/_0.1)] outline-none",
          className,
        )}
        {...props}
      >
        <div
          aria-hidden="true"
          data-sheet-handle
          onPointerDown={onHandlePointerDown}
          onPointerMove={onHandlePointerMove}
          onPointerUp={(e) => finishHandleDrag(e, false)}
          onPointerCancel={(e) => finishHandleDrag(e, true)}
          className="flex w-full shrink-0 cursor-grab items-center justify-center py-2.5 touch-none sm:hidden"
        >
          <span className="h-1 w-10 rounded-full bg-[rgb(244_242_236_/_0.26)]" />
        </div>
        {children}
        <DialogPrimitive.Close
          ref={closeRef}
          aria-label="Close dialog"
          className={cn(
            "absolute right-3 top-3 inline-grid h-10 w-10 place-items-center rounded-[var(--radius-sm)] text-text-secondary transition-[background-color,color,transform] duration-[var(--dur-fast)] ease-[var(--ease-out)] hover:bg-bg-raised hover:text-text-primary active:scale-[0.94]",
            !showCloseButton && "sr-only",
          )}
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPortal>
  );
});
DialogContent.displayName = DialogPrimitive.Content.displayName;

export function DialogHeader({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("pr-10", className)} {...props} />;
}

export const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-[20px] font-semibold leading-7 tracking-[-0.01em] text-text-primary", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

export const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("mt-1.5 text-sm leading-5 text-text-secondary", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export function DialogFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("mt-5 flex flex-wrap items-center justify-end gap-2", className)}
      {...props}
    />
  );
}
