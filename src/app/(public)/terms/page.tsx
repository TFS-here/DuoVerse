import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";

export const metadata = { title: "Terms of Service" };

export default function TermsPage() {
  return (
    <main id="main" className="mx-auto max-w-[780px] space-y-6 px-5 py-10">
      <div className="space-y-2">
        <span className="inline-block rounded-full border border-border-strong bg-bg-raised px-3 py-1 text-xs font-semibold text-text-secondary">
          Closed Beta Draft · Pending Legal Review
        </span>
        <h1 className="font-display text-3xl font-bold text-text-primary">Terms of Service</h1>
        <p className="text-sm text-text-muted">
          Applies to the invite-only DuoVerse Closed Beta. Final legally reviewed terms will replace
          this draft before public launch.
        </p>
      </div>

      <section className="space-y-4 rounded-[var(--radius-xl)] bg-bg-surface p-6 text-sm leading-6 text-text-secondary">
        <div>
          <h2 className="text-base font-bold text-text-primary">1. Eligibility &amp; Accounts</h2>
          <p className="mt-1">
            You must provide accurate registration details and keep your account credentials
            private. One person should not impersonate staff or use reserved names.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">2. Free Closed Beta Scope</h2>
          <p className="mt-1">
            DuoVerse Closed Beta is provided free of charge for casual 2-player games, messaging,
            and audio-only voice chat. There are no cash-out rewards, gambling mechanics, or paid
            transactions.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">3. Respectful Conduct</h2>
          <p className="mt-1">
            Harassment, threats, cheating, spam, and attempts to disrupt or bypass room, chat, or
            voice security are prohibited and may result in feature restrictions or suspension.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">4. Beta Availability</h2>
          <p className="mt-1">
            During Closed Beta, live room states, matchmaking queues, and temporary presence data
            may reset during restarts or updates. Accounts, friendships, Duo links, and completed
            match records are stored in PostgreSQL.
          </p>
        </div>
      </section>

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="secondary">
          <Link href={ROUTES.privacy}>Privacy Policy</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href={ROUTES.guidelines}>Community Guidelines</Link>
        </Button>
        <Button asChild>
          <Link href={ROUTES.home}>Back to DuoVerse</Link>
        </Button>
      </div>
    </main>
  );
}
