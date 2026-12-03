export type BrandDetails = { description: string | null; contentPillars: string[] };
export type BrandText = { description: string; pillars: string };
export function brandDetailsFromText(value: BrandText): BrandDetails {
  const contentPillars = value.pillars
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (
    value.description.length > 2000 ||
    contentPillars.length > 100 ||
    contentPillars.some((line) => line.length > 200)
  )
    throw new Error('Description: maximum 2000 characters. Use up to 100 pillars, 200 characters each.');
  return { description: value.description || null, contentPillars };
}
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
export function mergeCreatorProfileImport(
  raw: string,
  current: Record<string, unknown>,
  brandId: string | null,
  brand?: BrandText,
) {
  if (raw.length > 262144) throw new Error('Profile JSON must be at most 256 KiB.');
  const data: unknown = JSON.parse(raw);
  if (!isObject(data)) throw new Error('Choose one creator profile JSON object.');
  if ('brandId' in data && data.brandId !== brandId)
    throw new Error(
      'This JSON belongs to a different creator. Select that creator or remove brandId to explicitly import portable instructions.',
    );
  // Do not silently clear canonical images, approved voices or other omitted settings.
  const merged: Record<string, unknown> = { ...current, ...data, brandId };
  if (isObject(data.productionDefaults) && isObject(current.productionDefaults))
    merged.productionDefaults = { ...current.productionDefaults, ...data.productionDefaults };
  if ('brandDetails' in data && !brandId) throw new Error('Select a creator before importing brand details.');
  if (brand && isObject(data.brandDetails))
    merged.brandDetails = { ...brandDetailsFromText(brand), ...data.brandDetails };
  return merged;
}
