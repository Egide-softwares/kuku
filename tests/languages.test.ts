import { describe, expect, it } from 'vitest';
import { dateWords } from '../src/domain/alert-text';
import en from '../src/i18n/locales/en.json';
import fr from '../src/i18n/locales/fr.json';
import rw from '../src/i18n/locales/rw.json';

const flat = (o: object, at = ''): [string, string][] =>
  Object.entries(o).flatMap(([k, v]: [string, unknown]) => (typeof v === 'object' ? flat(v as object, `${at}${k}.`) : [[at + k, v as string]]));
const english = new Map(flat(en));
const slots = (text: string) => [...new Set(text.match(/{{\w+}}/g))].sort().join(' ');

describe.each([['Kinyarwanda', rw], ['French', fr]])('%s', (_, file) => {
  const texts = new Map(flat(file));
  it('has every text, and no others', () => expect([...texts.keys()].sort()).toEqual([...english.keys()].sort()));
  it('leaves no text empty', () => expect([...texts].filter(([k, v]) => !v.trim() && english.get(k)).map(([k]) => k)).toEqual([]));
  it('fills in the same names and numbers', () => expect([...texts].filter(([k, v]) => slots(v) !== slots(english.get(k) ?? '')).map(([k]) => k)).toEqual([]));
});

it('writes dates the way people say them', () => {
  expect(dateWords('rw', '2026-12-07', true)).toBe('7 Ukuboza 2026');
  expect(dateWords('rw', '2026-12-07')).toBe('7 Uku');
  expect(dateWords('fr', '2026-12-07', true)).toBe('7 déc. 2026');
});
