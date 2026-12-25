import { spawnSync } from "node:child_process";
import type { SecretName } from "../apps/worker/src/config.ts";

/** Sends the value through standard input, so it never appears in the process list or shell history. */
export function saveSecret(name: SecretName, value: string) {
  if (!/^[\x21-\x7e]+$/.test(value) || /["\\]/.test(value)) throw new Error("That value has unexpected characters. Copy it again.");
  const r = spawnSync("/usr/bin/security", ["-i"], { input: `add-generic-password -U -s fairlead -a ${name} -w "${value}"\n`, encoding: "utf8" });
  if (r.status !== 0 || /error/i.test(r.stderr)) throw new Error("The Keychain did not accept the value.");
}
