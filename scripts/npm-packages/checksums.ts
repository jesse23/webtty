// The checksums that go with the packed packages, from the job that packs them to the one that
// publishes them (service, ADR 083).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** In the form of `sha256sum`, also among the files of a GitHub release. */
export const SUMS = 'SHA256SUMS';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

function sumsOf(folder: string): string {
  const files = fs.readdirSync(folder).filter((file) => file.endsWith('.tgz'));
  return files
    .sort()
    .map((file) => `${sha256(fs.readFileSync(path.join(folder, file)))}  ${file}\n`)
    .join('');
}

/** Writes the file; its own checksum stands for all. */
export function writeSums(folder: string): string {
  const sums = sumsOf(folder);
  fs.writeFileSync(path.join(folder, SUMS), sums);
  return sha256(sums);
}

/** Throws unless the packages are those of the file, and the file is the one of `expected`. */
export function checkSums(folder: string, expected?: string): void {
  const told = fs.readFileSync(path.join(folder, SUMS), 'utf8');
  if (told !== sumsOf(folder))
    throw new Error(`the packages in ${folder} are not those of ${SUMS}`);
  if (expected && sha256(told) !== expected)
    throw new Error(`${SUMS} in ${folder} is not the one that was tested: ${expected}`);
}
