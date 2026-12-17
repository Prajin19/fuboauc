import { existsSync, readFileSync } from 'fs';
import path from 'path';

/**
 * prisma/data/nationality.csv: "name,code", one row per catalog player, the code a flag-icons
 * country code ("ar", "gb-eng"). The seed merges it into Player.nationalityCode by player name.
 */
export const NATIONALITY_CSV_PATH = 'prisma/data/nationality.csv';

const FLAG_CODE = /^[a-z]{2}(-[a-z]{3})?$/;

/** What a name is matched on: case, accents and spacing are ignored. */
export function nationalityKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/** The file's codes by name key (none if the file is missing); throws on a malformed row. */
export function loadNationalityCodes(
  file = path.join(process.cwd(), NATIONALITY_CSV_PATH)
): Map<string, { name: string; code: string }> {
  const codes = new Map<string, { name: string; code: string }>();
  if (!existsSync(file)) return codes;
  const [header, ...lines] = readFileSync(file, 'utf8').replace(/^﻿/, '').split(/\r?\n/);
  if (header.trim().toLowerCase().replace(/\s/g, '') !== 'name,code') {
    throw new Error(`${file}: expected the header "name,code"`);
  }
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const at = line.lastIndexOf(',');
    const name = line.slice(0, at).trim().replace(/^"(.*)"$/, '$1');
    const code = line.slice(at + 1).trim().toLowerCase();
    if (at < 0 || !name || !FLAG_CODE.test(code)) throw new Error(`${file}: row ${i + 2} is not "name,code"`);
    codes.set(nationalityKey(name), { name, code });
  });
  return codes;
}

/** Catalog players the file has no code for, and names in the file that match no player. */
export function unmatchedNationalities(playerNames: string[], codes = loadNationalityCodes()) {
  const players = new Set(playerNames.map(nationalityKey));
  return {
    playersWithoutCode: playerNames.filter((n) => !codes.has(nationalityKey(n))),
    namesWithoutPlayer: Array.from(codes.values())
      .filter((c) => !players.has(nationalityKey(c.name)))
      .map((c) => c.name),
  };
}
