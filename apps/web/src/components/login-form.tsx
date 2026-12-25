"use client";
import { useActionState } from "react";
import { signIn } from "@/lib/actions";
import { Button } from "./ui";

export function LoginForm() {
  const [error, action, pending] = useActionState(signIn, null);
  return (
    <form action={action} className="space-y-4">
      <label className="block space-y-1.5"><span>Email</span><input className="field" name="email" type="email" autoComplete="username" required autoFocus /></label>
      <label className="block space-y-1.5"><span>Password</span><input className="field" name="password" type="password" autoComplete="current-password" required /></label>
      <p role="alert" className="min-h-5 text-xs text-bad">{error}</p>
      <Button type="submit" tone="primary" className="w-full justify-center" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</Button>
    </form>
  );
}
