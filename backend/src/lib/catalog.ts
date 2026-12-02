/** Item categories (FR-6). "other" needs a typed name. */
export const CATEGORIES = [
  'phone', 'bag', 'wallet', 'id_documents', 'keys', 'clothing',
  'electronics', 'umbrella', 'shopping', 'children', 'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

/** Transport context (FR-7). Every report must be linked to one of these. */
export const TRIP_TYPES = ['bus', 'moto_taxi', 'taxi', 'train', 'boat', 'station', 'other'] as const;

/**
 * FR-13: photos of these items can show private information (screens, ID cards, bank cards),
 * so they are never shown in public listings. Only the finder sees them.
 */
export const PRIVATE_PHOTO_CATEGORIES: ReadonlySet<string> = new Set(['phone', 'id_documents', 'wallet']);
