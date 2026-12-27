// Reading and writing the brand file in the working folder.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { BRAND_PATH, BrandFile, checkBrandFile } from './brand.js';
import { FormatError } from './formats/index.js';

/** The brand file, or an empty one when there is none yet. */
export async function readBrand(cwd: string): Promise<{ brand: BrandFile; exists: boolean }> {
  const text = await readFile(path.join(cwd, BRAND_PATH), 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });
  if (text === null) return { brand: BrandFile.parse({}), exists: false };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new FormatError(`${BRAND_PATH} isn't valid JSON: ${(e as Error).message}`);
  }
  const checked = checkBrandFile(raw);
  if (!checked.ok) throw new FormatError(`${BRAND_PATH} can't be used: ${checked.problems.join('; ')}.`);
  return { brand: checked.brand, exists: true };
}

/** Writes the brand file whole, through a temporary file, so a reader never sees half of it. */
export async function writeBrand(cwd: string, brand: BrandFile): Promise<string> {
  const file = path.join(cwd, BRAND_PATH);
  await mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(BrandFile.parse(brand), null, 2)}\n`);
  await rename(temp, file);
  return file;
}
