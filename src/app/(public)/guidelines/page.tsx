import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";

export const metadata = { title: "Community Guidelines" };

export default function GuidelinesPage() {
  return (
    <main id="main" className="mx-auto max-w-[780px] space-y-6 px-5 py-10">
      <div className="space-y-2">
        <span className="inline-block rounded-full border border-border-strong bg-bg-raised px-3 py-1 text-xs font-semibold text-text-secondary">
          Closed Beta Draft · Pending Review
        </span>
        <h1 className="font-display text-3xl font-bold text-text-primary">Community Guidelines</h1>
        <p className="text-sm text-text-muted">
          DuoVerse is built around mutual consent, respectful play, and safe private rooms.
        </p>
      </div>

      <section className="space-y-4 rounded-[var(--radius-xl)] bg-bg-surface p-6 text-sm leading-6 text-text-secondary">
        <div>
          <h2 className="text-base font-bold text-text-primary">1. Respect Others</h2>
          <p className="mt-1">
            Treat friends and opponents politely in messages, rooms, and voice chat. Harassment,
            hate speech, intimidation, and unwanted persistence are not allowed.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">2. Consent First</h2>
          <p className="mt-1">
            Voice always starts muted and stays opt-in. Never pressure someone to unmute, share
            personal details, or keep playing after they decline.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">3. Fair Play &amp; Safety</h2>
          <p className="mt-1">
            Do not impersonate moderators, abuse invites, spam messages, or attempt to tamper with
            rooms or tokens. Use Block or Report whenever someone crosses your boundaries.
          </p>
        </div>
      </section>

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="secondary">
          <Link href={ROUTES.terms}>Terms of Service</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href={ROUTES.privacy}>Privacy Policy</Link>
        </Button>
        <Button asChild>
          <Link href={ROUTES.home}>Back to DuoVerse</Link>
        </Button>
      </div>
    </main>
  );
}
