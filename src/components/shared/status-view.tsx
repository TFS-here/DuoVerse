import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";

interface StatusViewProps {
  code?: string;
  title: string;
  description: string;
  referenceCode?: string;
  milestoneNote?: string;
  actionHref?: string;
  actionLabel?: string;
  /** Use "h2" inside AppShell where TopBar already owns the page's sole <h1>. */
  headingLevel?: "h1" | "h2";
}

/** Reusable status & Milestone-1 stub page component (plain, calm surfaces). */
export function StatusView({
  code,
  title,
  description,
  referenceCode,
  milestoneNote,
  actionHref = ROUTES.home,
  actionLabel = "Go to Home",
  headingLevel = "h1",
}: StatusViewProps) {
  const Heading = headingLevel;
  return (
    <section className="mx-auto max-w-[640px] rounded-[var(--radius-xl)] bg-bg-surface p-6 sm:p-8">
      {code && (
        <span className="dv-mono inline-block rounded-full bg-bg-raised px-3 py-1 text-xs font-semibold text-primary">
          {code}
        </span>
      )}
      <Heading className="mt-3 text-[24px] font-bold leading-8 text-text-primary sm:text-[28px] sm:leading-9">
        {title}
      </Heading>
      <p className="mt-2 text-base leading-6 text-text-secondary">{description}</p>
      {referenceCode && (
        <p className="dv-mono mt-3 text-xs text-text-muted">Reference: {referenceCode}</p>
      )}
      {milestoneNote && (
        <p className="mt-4 rounded-[var(--radius-md)] border border-border-subtle bg-bg-raised px-3.5 py-2.5 text-sm leading-5 text-text-secondary">
          {milestoneNote}
        </p>
      )}
      <div className="mt-6 flex flex-wrap gap-3">
        <Button asChild>
          <Link href={actionHref}>{actionLabel}</Link>
        </Button>
      </div>
    </section>
  );
}
