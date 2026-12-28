"use client";

import { useEffect } from "react";
import { StatusLayout } from "@/components/layouts/status-layout";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { ROUTES } from "@/lib/constants/routes";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("Unhandled route error:", error);
  }, [error]);

  return (
    <StatusLayout>
      <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
        <span className="dv-mono inline-block rounded-full bg-bg-raised px-3 py-1 text-xs font-semibold text-danger">
          500
        </span>
        <h1 className="mt-3 text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
          Something went wrong
        </h1>
        <p className="mt-2 text-base leading-6 text-text-secondary">
          We hit an unexpected error loading this screen. Try again or return Home.
        </p>
        {error.digest && (
          <p className="dv-mono mt-3 text-xs text-text-muted">Reference: {error.digest}</p>
        )}
        <div className="mt-6 flex flex-wrap gap-3">
          <Button onClick={reset}>Retry</Button>
          <Button asChild variant="secondary">
            <Link href={ROUTES.home}>Go to Home</Link>
          </Button>
        </div>
      </section>
    </StatusLayout>
  );
}
