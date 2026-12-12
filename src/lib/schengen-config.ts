/**
 * Schengen membership used by the 90/180 counter. Keep this the single source.
 * lastVerified is set only after checking the official list:
 * https://home-affairs.ec.europa.eu/policies/schengen/schengen-area_en
 */
export const SCHENGEN_CONFIG = {
  lastVerified: '2026-12-12' as string | null,
  source: 'https://home-affairs.ec.europa.eu/policies/schengen/schengen-area_en',
  // ISO 3166-1 alpha-2 codes of full Schengen members.
  members: [
    'AT', 'BE', 'BG', 'HR', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IS', 'IT',
    'LV', 'LI', 'LT', 'LU', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'CH',
  ],
  // Microstates with open borders to Schengen neighbours; not formal members. How the 90/180
  // rule treats days there was NOT verified (open question, 2026-12-12). They are counted here
  // (the conservative choice) because they are normally reached through Schengen countries.
  deFacto: ['MC', 'SM', 'VA', 'AD'],
  // Counts toward the 90 days although not a member: Gibraltar since 15 July 2026 under the
  // EU–UK agreement (House of Commons Library CBP-10980).
  countsSince: { GI: '2026-07-15' } as Record<string, string>,
  // Commission found Cyprus ready on 2026-12-01; Council decision pending, no date. Not counted yet.
  pending: ['CY'],
  // Åland (AX) is part of Finland; Natural Earth lists it separately.
  aliases: { AX: 'FI' } as Record<string, string>,
};

export function isSchengen(iso: string | null | undefined, date?: string): boolean {
  if (!iso) return false;
  const c = SCHENGEN_CONFIG.aliases[iso] ?? iso;
  const since = SCHENGEN_CONFIG.countsSince[c];
  if (since) return !date || date >= since;
  return SCHENGEN_CONFIG.members.includes(c) || SCHENGEN_CONFIG.deFacto.includes(c);
}

export const UK_NOTE = {
  verified: '2026-12-12',
  text: 'UK (separate from Schengen): US passport holders need an Electronic Travel Authorisation (ETA), £20, valid 2 years or until the passport expires, for visits of up to 6 months each. Needed when entering from Ireland too. Each traveller needs their own.',
  url: 'https://www.gov.uk/eta',
};

export const SCHENGEN_DISCLAIMER = 'Planning aid only — confirm with official sources.';
export const ETIAS_URL = 'https://travel-europe.europa.eu/etias_en';
export const EU_CALCULATOR_URL = 'https://home-affairs.ec.europa.eu/policies/schengen-borders-and-visa/border-crossing_en';
