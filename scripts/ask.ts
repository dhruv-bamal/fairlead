import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

export async function ask(question: string, { hidden = false } = {}): Promise<string> {
  if (!process.stdin.isTTY) throw new Error("Run this in a terminal window.");
  let mute = false;
  const output = new Writable({ write: (chunk, _enc, done) => { if (!mute) process.stdout.write(chunk); done(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  const answer = rl.question(`${question}: `);
  mute = hidden;
  const value = (await answer).trim();
  rl.close();
  if (hidden) process.stdout.write("\n");
  return value;
}
