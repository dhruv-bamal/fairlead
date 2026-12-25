"use client";
import { createContext, useContext, type ReactNode } from "react";
import type { MailState } from "@/lib/data";

const Context = createContext<MailState | null>(null);
/** Lets any message card know whether Gmail is connected and what it may do. */
export const GmailProvider = ({ state, children }: { state: MailState; children: ReactNode }) => <Context value={state}>{children}</Context>;
export const useGmail = () => useContext(Context);

/** Opens the conversation in the connected account, even when several are signed in. */
export const threadUrl = (state: MailState | null, thread: string | null) =>
  state?.address && thread ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(state.address)}#all/${thread}` : null;
