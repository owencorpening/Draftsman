import { Articles } from './articles.js';
import { findSlots, markSlot, type Slot } from './slots.js';

export async function findSlotsInFile(p: string, cwd = process.cwd(), articles = new Articles(cwd)): Promise<{ path: string; slots: Slot[] }> {
  const a = await articles.open(p);
  return { path: a.path, slots: findSlots(a.text) };
}

export async function markSlotInFile(p: string, line: number, description: string, cwd = process.cwd(), articles = new Articles(cwd)): Promise<{ path: string; slot: Slot }> {
  const a = await articles.open(p);
  const { text, slot } = markSlot(a.text, line, description);
  await articles.write(a, text);
  return { path: a.path, slot };
}
