import type { StyleSpecification } from 'maplibre-gl';

export const BASEMAPS = {
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
  positron: 'https://tiles.openfreemap.org/styles/positron',
} as const;

/** Load an OpenFreeMap style and make country (admin level 2) borders thicker and darker. */
export async function loadStyle(name: keyof typeof BASEMAPS): Promise<StyleSpecification> {
  const res = await fetch(BASEMAPS[name]);
  const style = (await res.json()) as StyleSpecification;
  const layers: any[] = style.layers as any[];
  const out: any[] = [];
  for (const l of layers) {
    const isBoundary = l['source-layer'] === 'boundary' && l.type === 'line';
    const isCountry = isBoundary && /"admin_level"\]?,\s*2\]/.test(JSON.stringify(l.filter ?? ''));
    if (isCountry && !String(l.id).includes('disputed')) {
      // White casing underneath so the border reads on any background.
      out.push({ ...l, id: l.id + '_casing', paint: { 'line-color': '#ffffff', 'line-opacity': 0.9,
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 3.5, 6, 5, 12, 8] } });
      out.push({ ...l, paint: { ...l.paint, 'line-color': '#3a2f5b', 'line-opacity': 1,
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.6, 6, 2.4, 12, 4] } });
    } else out.push(l);
  }
  style.layers = out;
  return style;
}
