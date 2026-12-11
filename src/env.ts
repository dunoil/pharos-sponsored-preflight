import { existsSync, readFileSync } from 'node:fs';

/** Minimal .env loader. Shell environment variables win over .env entries. */
export function loadDotEnv(envPath: string): void {
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

/** Returns the private key for a slot without ever logging it. */
export function keyForSlot(slot: 'A' | 'B' | 'C' | 'WARMUP'): string {
  const name = `PRIVATE_KEY_${slot}`;
  const raw = (process.env[name] || '').trim();
  if (!/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(`${name} is missing or not a 32-byte hex key. Copy .env.example to .env first.`);
  }
  return raw.startsWith('0x') ? raw : `0x${raw}`;
}
