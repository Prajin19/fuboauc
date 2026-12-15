/**
 * Club themes: each club's 2026–27 kit colours. The Home kit becomes a light theme and the Away kit a
 * dark theme (see buildKitTheme). Ids are stored in users' saved preferences, so keep them stable.
 */

export interface KitColours {
  primary: string;
  secondary: string;
  /** The kit's colours in words, e.g. "Red / White". */
  label?: string;
}

export interface Club {
  /** Lowercase letters, digits and dashes, e.g. "fc-example". Saved in preferences: never rename. */
  id: string;
  name: string;
  home: KitColours;
  away: KitColours;
}

/** The 15 clubs and their 2026–27 kits (hex values exactly as provided). */
export const CLUBS: Club[] = [
  { id: 'real-madrid', name: 'Real Madrid', home: { primary: '#ffffff', secondary: '#13382c', label: 'White / Dark Green (with Pink stripes)' }, away: { primary: '#13382c', secondary: '#f4f1ea', label: 'Dark Green / Off-White' } },
  { id: 'fc-barcelona', name: 'FC Barcelona', home: { primary: '#004d98', secondary: '#a50044', label: 'Deep Blue / Garnet Red' }, away: { primary: '#3b1e54', secondary: '#d4af37', label: 'Field Purple / Metallic Gold (with Black)' } },
  { id: 'manchester-united', name: 'Manchester United', home: { primary: '#da291c', secondary: '#ffffff', label: 'Red / White' }, away: { primary: '#164194', secondary: '#da291c', label: 'Royal Blue / Red & White' } },
  { id: 'paris-saint-germain', name: 'Paris Saint-Germain', home: { primary: '#004170', secondary: '#da291c', label: 'Navy Blue / Red' }, away: { primary: '#ffffff', secondary: '#004170', label: 'White / Navy Blue & Red' } },
  { id: 'manchester-city', name: 'Manchester City', home: { primary: '#6cabdd', secondary: '#ffffff', label: 'Sky Blue / White' }, away: { primary: '#121212', secondary: '#f3e5ab', label: 'Black / Pale Yellow' } },
  { id: 'liverpool', name: 'Liverpool', home: { primary: '#c8102e', secondary: '#ffffff', label: 'Red / White' }, away: { primary: '#ffffff', secondary: '#c8102e', label: 'White / Red' } },
  { id: 'juventus', name: 'Juventus', home: { primary: '#000000', secondary: '#ffffff', label: 'Black / White' }, away: { primary: '#f4a6b8', secondary: '#000000', label: 'Pink / Black' } },
  { id: 'bayern-munich', name: 'Bayern Munich', home: { primary: '#dc052d', secondary: '#ffffff', label: 'Deep Red / White & Gold' }, away: { primary: '#ffffff', secondary: '#0e2240', label: 'White / Navy Blue & Red' } },
  { id: 'chelsea', name: 'Chelsea', home: { primary: '#034694', secondary: '#ffffff', label: 'Royal Blue / White' }, away: { primary: '#111111', secondary: '#d4af37', label: 'Black / Gold' } },
  { id: 'arsenal', name: 'Arsenal', home: { primary: '#ef0107', secondary: '#ffffff', label: 'Red / Dark Red & White' }, away: { primary: '#132257', secondary: '#fde100', label: 'Collegiate Navy / Yellow & Red' } },
  { id: 'tottenham-hotspur', name: 'Tottenham Hotspur', home: { primary: '#ffffff', secondary: '#132257', label: 'White / Navy Blue' }, away: { primary: '#0b132b', secondary: '#ff4e88', label: 'Obsidian Navy / Pink & Orange' } },
  { id: 'atletico-madrid', name: 'Atlético Madrid', home: { primary: '#cb3524', secondary: '#ffffff', label: 'Red / White' }, away: { primary: '#111111', secondary: '#39ff14', label: 'Black / Fluorescent Green' } },
  { id: 'inter-milan', name: 'Inter Milan', home: { primary: '#010e80', secondary: '#000000', label: 'Royal Blue / Black' }, away: { primary: '#ffffff', secondary: '#0f2145', label: 'White / Navy Blue' } },
  { id: 'ac-milan', name: 'AC Milan', home: { primary: '#fb090b', secondary: '#000000', label: 'Red / Black' }, away: { primary: '#ffffff', secondary: '#fb090b', label: 'White / Red & Black (with Gold crest)' } },
  { id: 'borussia-dortmund', name: 'Borussia Dortmund', home: { primary: '#fde100', secondary: '#000000', label: 'Yellow / Black' }, away: { primary: '#000000', secondary: '#fde100', label: 'Black / Yellow' } },
];

export function findClub(id: string): Club | undefined {
  return CLUBS.find((c) => c.id === id);
}
