import type { ReactNode } from "react";
import { Logo } from "@/components/shared/logo";

interface StatusLayoutProps {
  children: ReactNode;
}

export function StatusLayout({ children }: StatusLayoutProps) {
  return (
    <div className="flex min-h-dvh flex-col bg-bg-base">
      <header className="flex h-16 items-center border-b border-border-subtle px-4 sm:px-6">
        <div className="inline-flex items-center gap-2.5 font-display text-[17px] font-bold leading-6 text-text-primary">
          <Logo size={32} />
          <span>DuoVerse</span>
        </div>
      </header>
      <main id="main" className="flex flex-1 items-center justify-center px-4 py-8 sm:px-6">
        <div className="w-full max-w-[640px]">{children}</div>
      </main>
    </div>
  );
}
