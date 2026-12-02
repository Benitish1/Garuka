import type { IconName } from '@/components/ui';

/** Item categories (FR-6). Must match backend/src/lib/catalog.ts. */
export const CATEGORIES = [
  'phone', 'bag', 'wallet', 'id_documents', 'keys', 'clothing',
  'electronics', 'umbrella', 'shopping', 'children', 'other',
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_ICONS: Record<Category, IconName> = {
  phone: 'cellphone',
  bag: 'bag-personal',
  wallet: 'wallet',
  id_documents: 'card-account-details',
  keys: 'key-variant',
  clothing: 'tshirt-crew',
  electronics: 'laptop',
  umbrella: 'umbrella',
  shopping: 'shopping',
  children: 'baby-carriage',
  other: 'help-box',
};

/** Photos of these are never shown publicly (FR-13). Must match the backend. */
export const PRIVATE_PHOTO_CATEGORIES: ReadonlySet<string> = new Set(['phone', 'id_documents', 'wallet']);

/** Transport context (FR-7). */
export const TRIP_TYPES = ['bus', 'moto_taxi', 'taxi', 'train', 'boat', 'station', 'other'] as const;
export type TripType = (typeof TRIP_TYPES)[number];

export const TRIP_ICONS: Record<TripType, IconName> = {
  bus: 'bus',
  moto_taxi: 'motorbike',
  taxi: 'taxi',
  train: 'train',
  boat: 'ferry',
  station: 'bus-stop',
  other: 'dots-horizontal',
};

export const MAX_PHOTOS = 3;
