"use client";
import clsx from "clsx";
import { Check, CircleHelp, Minus, TriangleAlert } from "lucide-react";
import type { ButtonHTMLAttributes, FormEvent, ReactNode } from "react";

const TONES = {
  primary: "bg-accent text-on-accent border-transparent hover:opacity-90",
  plain: "bg-panel border-line hover:bg-raised",
  ghost: "border-transparent text-muted hover:text-ink hover:bg-raised",
};
export function Button({ tone = "plain", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof TONES }) {
  return <button type="button" {...props} className={clsx("inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50", TONES[tone], className)} />;
}

/** A form action clears the form even when saving fails. This keeps what was typed. */
export const submits = (run: (form: FormData) => void) => (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  run(new FormData(e.currentTarget));
};

export const Tag = ({ children, className }: { children: ReactNode; className?: string }) => (
  <span className={clsx("inline-flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-xs whitespace-nowrap", className)}>{children}</span>
);

const STATUS = {
  open: { icon: Check, text: "Open", tone: "text-good" },
  closed: { icon: Minus, text: "Closed", tone: "text-bad" },
  unverified: { icon: CircleHelp, text: "Unverified", tone: "text-warn" },
  verified: { icon: Check, text: "Verified", tone: "text-good" },
  estimated: { icon: TriangleAlert, text: "Inferred", tone: "text-warn" },
  unavailable: { icon: Minus, text: "Not stated", tone: "text-muted" },
} as const;
export function Status({ value, title }: { value: keyof typeof STATUS; title?: string }) {
  const { icon: Icon, text, tone } = STATUS[value];
  return <span title={title} className={clsx("inline-flex items-center gap-1 text-xs whitespace-nowrap", tone)}><Icon size={12} aria-hidden />{text}</span>;
}

/** One hue for every meter: length shows the amount, the number beside it says it exactly. */
export function Meter({ value, max, label }: { value: number; max: number; label: string }) {
  const share = max ? Math.min(1, value / max) : 0;
  return (
    <span role="meter" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={max} className="block h-1.5 w-full overflow-hidden rounded-full bg-track">
      <span className="block h-full rounded-full bg-accent transition-[width]" style={{ width: `${share * 100}%` }} />
    </span>
  );
}

export const Score = ({ value }: { value: number | null | undefined }) =>
  value == null ? <span className="text-xs text-muted">Not scored</span> : (
    <span className="flex w-20 items-center gap-2 tabular-nums" title={`Match ${value} out of 100`}>
      <span className="w-7 text-right font-semibold">{value}</span><Meter value={value} max={100} label="Match score" />
    </span>
  );

export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="rounded-lg border border-dashed border-line px-6 py-12 text-center"><p className="font-medium">{title}</p><div className="mx-auto mt-1.5 max-w-md text-muted">{children}</div></div>
);

export const Page = ({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) => (
  <div className="flex h-dvh min-w-0 flex-col">
    <header className="flex min-h-13 shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-6 py-2"><h1 className="font-semibold">{title}</h1><div className="flex flex-wrap items-center gap-2">{actions}</div></header>
    <div className="min-h-0 flex-1 overflow-auto">{children}</div>
  </div>
);

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="border-t border-line px-6 py-5"><h3 className="mb-3 font-semibold">{title}</h3>{children}</section>
);
export const Bullets = ({ items }: { items: string[] }) => <ul className="list-disc space-y-1 pl-4 marker:text-muted">{items.map((i) => <li key={i}>{i}</li>)}</ul>;
