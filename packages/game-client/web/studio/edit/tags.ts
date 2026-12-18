/** Colour codes for rarity (cards, relics, potions), monster kind, summon tier and buff/debuff kind. */
export const TAG_COLORS: Record<string, string> = {
  starter: '#9aa3b8', common: '#d8dce6', uncommon: '#5aa8f0', rare: '#f0c040', special: '#40d0c0', curse: '#b070e0',
  normal: '#9ad08a', elite: '#f09030', boss: '#f04860',
  easy: '#6fd08a', hard: '#f0d040',
  buff: '#6fd08a', debuff: '#f07060', neutral: '#9aa3b8',
};
export const tagColor = (t: string | undefined) => TAG_COLORS[t ?? ''] ?? '#8a93a8';
const ORDER = ['starter', 'common', 'uncommon', 'rare', 'special', 'curse', 'easy', 'normal', 'hard', 'elite', 'boss', 'buff', 'debuff', 'neutral'];
export const tagSort = (a: string, b: string) => (ORDER.indexOf(a) < 0 ? 99 : ORDER.indexOf(a)) - (ORDER.indexOf(b) < 0 ? 99 : ORDER.indexOf(b)) || a.localeCompare(b);
