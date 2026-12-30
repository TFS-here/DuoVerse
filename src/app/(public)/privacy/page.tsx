import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/constants/routes";

export const metadata = { title: "Privacy Policy" };

export default function PrivacyPage() {
  return (
    <main id="main" className="mx-auto max-w-[780px] space-y-6 px-5 py-10">
      <div className="space-y-2">
        <span className="inline-block rounded-full border border-border-strong bg-bg-raised px-3 py-1 text-xs font-semibold text-text-secondary">
          Closed Beta Draft · Pending Legal Review
        </span>
        <h1 className="font-display text-3xl font-bold text-text-primary">Privacy Policy</h1>
        <p className="text-sm text-text-muted">
          Describes how the invite-only DuoVerse Closed Beta handles your data. Final legally
          reviewed privacy text will replace this draft before public launch.
        </p>
      </div>

      <section className="space-y-4 rounded-[var(--radius-xl)] bg-bg-surface p-6 text-sm leading-6 text-text-secondary">
        <div>
          <h2 className="text-base font-bold text-text-primary">1. Account &amp; Profile Data</h2>
          <p className="mt-1">
            We store your email address, hashed password (Argon2id), birth date (used strictly for
            age eligibility and never shown to other players), public UID, nickname, bio, cover, and
            avatar configuration.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">2. Voice Chat (No Recording)</h2>
          <p className="mt-1">
            Party voice is audio-only via LiveKit Cloud and always starts muted. DuoVerse does not
            record, store, or transcribe voice audio. Microphone permission is requested only after
            you explicitly click Unmute or Start mic test.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">3. Cookies &amp; Security</h2>
          <p className="mt-1">
            DuoVerse uses strictly necessary cookies (
            <code className="dv-mono text-text-primary">dv_session</code> and{" "}
            <code className="dv-mono text-text-primary">dv_csrf</code>) for login security and CSRF
            protection. We do not sell your personal information or run third-party ad trackers.
          </p>
        </div>

        <div>
          <h2 className="text-base font-bold text-text-primary">4. Safety &amp; Exports</h2>
          <p className="mt-1">
            You can control discoverability, online status, read receipts, and blocked players from
            Settings. You can download a JSON snapshot of your account data anytime from{" "}
            <Link href={ROUTES.settingsAccount} className="text-info underline">
              Account Settings
            </Link>
            . Report confidentiality is enforced — reported players are never shown who reported
            them.
          </p>
        </div>
      </section>

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="secondary">
          <Link href={ROUTES.terms}>Terms of Service</Link>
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
