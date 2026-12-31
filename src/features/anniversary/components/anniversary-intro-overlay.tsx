"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import gsap from "gsap";
import { useGSAP } from "@gsap/react";
import { RotateCcw, Volume2, VolumeX, X } from "lucide-react";
import { Rose3DCanvas } from "@/features/anniversary/components/rose-3d-canvas";
import { AnniversaryMusicBox } from "@/features/anniversary/music-box";
import { ROUTES } from "@/lib/constants/routes";
import { useAnniversaryIntroStore } from "@/stores/use-anniversary-intro-store";
import { useUiPrefsStore } from "@/stores/use-ui-prefs-store";

gsap.registerPlugin(useGSAP);

const BLOCKED_ROUTES: readonly string[] = [
  ROUTES.landing,
  ROUTES.login,
  ROUTES.register,
  ROUTES.forgotPassword,
  ROUTES.suspended,
  ROUTES.maintenance,
];

function usePrefersReducedMotion(): boolean {
  const pref = useUiPrefsStore((s) => s.reduceMotion);
  const [osReduced, setOsReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setOsReduced(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  if (pref === "on") return true;
  if (pref === "off") return false;
  return osReduced;
}

export function AnniversaryIntroOverlay() {
  const pathname = usePathname();
  const open = useAnniversaryIntroStore((s) => s.open);
  const replayNonce = useAnniversaryIntroStore((s) => s.replayNonce);
  const consumePendingOnShellMount = useAnniversaryIntroStore(
    (s) => s.consumePendingOnShellMount,
  );
  const openReplay = useAnniversaryIntroStore((s) => s.openReplay);
  const dismiss = useAnniversaryIntroStore((s) => s.dismiss);

  const isBlockedRoute =
    BLOCKED_ROUTES.includes(pathname) ||
    pathname.startsWith("/admin") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/verify-email");

  useEffect(() => {
    if (!isBlockedRoute && !open) {
      consumePendingOnShellMount();
    }
  }, [isBlockedRoute, open, consumePendingOnShellMount]);

  if (!open || isBlockedRoute) return null;

  return <AnniversaryStage key={replayNonce} onDismiss={dismiss} onReplay={openReplay} />;
}

function AnniversaryStage({
  onDismiss,
  onReplay,
}: {
  onDismiss: () => void;
  onReplay: () => void;
}) {
  const reduced = usePrefersReducedMotion();
  const rootRef = useRef<HTMLDivElement>(null);
  const skipBtnRef = useRef<HTMLButtonElement>(null);
  const musicRef = useRef<AnniversaryMusicBox | null>(null);
  const progressRef = useRef({ value: reduced ? 1 : 0 });
  const pointerRef = useRef<{ x: number; y: number; active: boolean }>({
    x: 0,
    y: 0,
    active: false,
  });
  const closingRef = useRef(false);
  const userMutedRef = useRef(false);

  const [soundOn, setSoundOn] = useState(false);

  const handleClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    userMutedRef.current = true;
    musicRef.current?.setMuted(true);
    const el = rootRef.current;
    if (!el || reduced) {
      onDismiss();
      return;
    }
    gsap.to(el, {
      opacity: 0,
      scale: 0.985,
      duration: 0.28,
      ease: "power2.in",
      onComplete: onDismiss,
    });
  }, [onDismiss, reduced]);

  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    skipBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      prevFocus?.focus?.();
    };
  }, [handleClose]);

  useEffect(() => {
    const music = new AnniversaryMusicBox();
    musicRef.current = music;
    void music.start().then((started) => {
      if (!userMutedRef.current) setSoundOn(started);
    });

    const unlockOnce = () => {
      if (!musicRef.current || userMutedRef.current || closingRef.current) return;
      void musicRef.current.start().then((started) => {
        if (started && !userMutedRef.current) setSoundOn(true);
      });
    };
    window.addEventListener("pointerdown", unlockOnce, { once: true });

    return () => {
      window.removeEventListener("pointerdown", unlockOnce);
      music.dispose();
      musicRef.current = null;
    };
  }, []);

  const toggleSound = () => {
    const music = musicRef.current;
    if (!music) return;
    if (soundOn) {
      userMutedRef.current = true;
      music.setMuted(true);
      setSoundOn(false);
    } else {
      userMutedRef.current = false;
      music.setMuted(false);
      void music.start().then((ok) => setSoundOn(ok));
    }
  };

  useGSAP(
    () => {
      progressRef.current.value = reduced ? 1 : 0;

      if (reduced) {
        gsap.set("[data-anniv-crest], [data-anniv-line], [data-anniv-actions]", {
          opacity: 1,
          y: 0,
        });
        gsap.from("[data-anniv-line]", {
          opacity: 0,
          duration: 0.18,
          stagger: 0.08,
          ease: "power1.out",
        });
        return;
      }

      const tl = gsap.timeline({ defaults: { ease: "power3.out" } });
      tl.addLabel("bloom", 0.1)
        .to(progressRef.current, { value: 1, duration: 3.9, ease: "power2.inOut" }, "bloom")
        .fromTo(
          "[data-anniv-crest]",
          { opacity: 0, y: 10 },
          { opacity: 1, y: 0, duration: 0.7 },
          3.1,
        )
        .fromTo(
          "[data-anniv-line='1']",
          { opacity: 0, y: 14 },
          { opacity: 1, y: 0, duration: 0.85 },
          3.75,
        )
        .fromTo(
          "[data-anniv-line='2']",
          { opacity: 0, y: 12 },
          { opacity: 1, y: 0, duration: 0.85 },
          5.3,
        )
        .fromTo(
          "[data-anniv-line='3']",
          { opacity: 0, y: 12 },
          { opacity: 1, y: 0, duration: 0.9 },
          6.85,
        )
        .fromTo(
          "[data-anniv-actions]",
          { opacity: 0, y: 10 },
          { opacity: 1, y: 0, duration: 0.5 },
          7.8,
        );
    },
    { scope: rootRef, dependencies: [reduced] },
  );

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Anniversary dedication from Ebadi to Shifat"
      className="fixed inset-0 z-[80] flex flex-col items-center justify-between overflow-hidden px-5 pb-[calc(env(safe-area-inset-bottom)+24px)] pt-[calc(env(safe-area-inset-top)+16px)]"
      style={{
        background:
          "radial-gradient(ellipse 80% 60% at 50% 38%, #280c17 0%, #12080d 56%, #090609 100%)",
      }}
      onPointerMove={(e) => {
        const w = window.innerWidth || 1;
        const h = window.innerHeight || 1;
        pointerRef.current = {
          x: (e.clientX / w) * 2 - 1,
          y: (e.clientY / h) * 2 - 1,
          active: true,
        };
      }}
      onPointerLeave={() => {
        pointerRef.current.active = false;
      }}
    >
      <div className="flex w-full max-w-[980px] items-center justify-end gap-2">
        <button
          type="button"
          onClick={toggleSound}
          aria-label={soundOn ? "Mute ambient audio" : "Play ambient audio"}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-white/15 bg-white/[0.06] px-3.5 text-xs font-medium tracking-wide text-[#f7e7eb] backdrop-blur-md transition hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9eb5]"
        >
          {soundOn ? (
            <Volume2 className="h-3.5 w-3.5 text-[#ffadc2]" aria-hidden="true" />
          ) : (
            <VolumeX className="h-3.5 w-3.5 text-[#c8a9b2]" aria-hidden="true" />
          )}
          <span>{soundOn ? "Sound on" : "Sound off"}</span>
        </button>

        <button
          ref={skipBtnRef}
          type="button"
          onClick={handleClose}
          className="inline-flex min-h-[38px] items-center gap-1 rounded-full border border-white/15 bg-white/[0.06] px-3.5 text-xs font-medium tracking-wide text-[#f7e7eb] backdrop-blur-md transition hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9eb5]"
        >
          <span>Skip</span>
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>

      {/* True 60 FPS WebGL 3D blooming rose */}
      <div className="relative flex min-h-0 w-full max-w-[700px] flex-1 items-center justify-center">
        <div className="h-full max-h-[58dvh] w-full sm:max-h-[62dvh]">
          <Rose3DCanvas
            progressRef={progressRef}
            pointerRef={pointerRef}
            reduced={reduced}
          />
        </div>
      </div>

      <div
        className="w-full max-w-[640px] shrink-0 text-center"
        style={{ fontFamily: "var(--font-editorial), Georgia, serif" }}
      >
        <p
          data-anniv-crest
          className="text-sm font-medium tracking-[0.22em] text-[#ffb8c9] uppercase sm:text-base"
          style={{ opacity: reduced ? 1 : 0 }}
        >
          Ebadi <span aria-label="loves">❤️</span> Shifat
        </p>

        <h1
          data-anniv-line="1"
          className="mt-2 text-[28px] font-semibold italic leading-tight text-[#fff2f5] sm:text-[40px]"
          style={{
            opacity: reduced ? 1 : 0,
            textShadow: "0 2px 24px rgba(244, 72, 114, 0.32)",
          }}
        >
          Happy Anniversary My happiness.
        </h1>

        <p
          data-anniv-line="2"
          className="mt-2 text-[19px] font-normal italic leading-snug text-[#f2cdd7] sm:text-[24px]"
          style={{ opacity: reduced ? 1 : 0 }}
        >
          Thank you for being with me.
        </p>

        <p
          data-anniv-line="3"
          className="mt-1.5 text-[18px] font-medium leading-snug text-[#f7d8b5] sm:text-[22px]"
          style={{ opacity: reduced ? 1 : 0 }}
        >
          This game is dedicated to you, my Love.
        </p>

        <div
          data-anniv-actions
          className="mt-5 flex items-center justify-center gap-3"
          style={{ opacity: reduced ? 1 : 0 }}
        >
          <button
            type="button"
            onClick={handleClose}
            className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#f8e6ec] px-7 text-sm font-semibold tracking-wide text-[#1a0b10] shadow-[0_10px_28px_rgba(225,52,96,0.3)] transition hover:bg-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9eb5]"
            style={{ fontFamily: "var(--font-body), system-ui, sans-serif" }}
          >
            Enter DuoVerse
          </button>

          <button
            type="button"
            onClick={() => {
              userMutedRef.current = false;
              musicRef.current?.setMuted(false);
              onReplay();
            }}
            aria-label="Replay intro animation"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full border border-white/18 bg-white/[0.06] text-[#f4d7e0] transition hover:bg-white/[0.12] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ff9eb5]"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
