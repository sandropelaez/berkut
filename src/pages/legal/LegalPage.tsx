import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Logo } from "@/components/ui";

/** Shared shell for the public Privacy Policy and Terms pages. */
export default function LegalPage({
  title,
  updated,
  children,
}: {
  title: string;
  updated: string;
  children: ReactNode;
}) {
  return (
    <div className="min-h-screen px-6 pt-[calc(32px+env(safe-area-inset-top))] pb-[calc(32px+env(safe-area-inset-bottom))]">
      <article className="mx-auto w-full max-w-content space-y-5 text-body">
        <Link to="/welcome" aria-label="Berkut home" className="inline-flex">
          <Logo size={32} wordmark />
        </Link>
        <header>
          <h1 className="text-title-lg">{title}</h1>
          <p className="mt-1 text-small text-berkut-ink-muted">Last updated {updated}</p>
        </header>
        <div className="space-y-5 [&_h2]:text-title-sm [&_h2]:mt-6 [&_ul]:list-disc [&_ul]:pl-5 [&_ul]:space-y-1 [&_a]:text-berkut-turquoise-ink [&_a:hover]:underline">
          {children}
        </div>
        <footer className="pt-6 text-small text-berkut-ink-muted">
          <LegalLinks />
        </footer>
      </article>
    </div>
  );
}

/** "Privacy Policy · Terms" links, used on the public pages. */
export function LegalLinks({ className = "" }: { className?: string }) {
  return (
    <nav aria-label="Legal" className={`flex justify-center gap-3 text-small text-berkut-ink-muted ${className}`}>
      <Link to="/privacy" className="hover:underline">
        Privacy Policy
      </Link>
      <span aria-hidden>·</span>
      <Link to="/terms" className="hover:underline">
        Terms
      </Link>
    </nav>
  );
}
