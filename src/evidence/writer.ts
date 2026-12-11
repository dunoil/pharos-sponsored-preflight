// Evidence writer: timestamped files, never overwrites an earlier run.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { toJson } from '../send.js';

export function runId(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

export async function writeEvidence(
  evidenceDir: string,
  name: string,
  data: unknown,
  format: 'json' | 'md' = 'json',
): Promise<string> {
  await mkdir(evidenceDir, { recursive: true });
  const file = path.join(evidenceDir, `${runId()}-${name}.${format}`);
  const content = format === 'json' ? `${toJson(data)}\n` : String(data);
  await writeFile(file, content, 'utf8');
  return file;
}
