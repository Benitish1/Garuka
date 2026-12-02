import type { TransportType } from '@/lib/types';
import type { IconName } from './ui';

export const TRANSPORT_ICONS: Record<TransportType, IconName> = {
  bus: 'bus',
  moto_taxi: 'motorbike',
  taxi: 'taxi',
  train: 'train',
  boat: 'ferry',
  other: 'dots-horizontal',
};
