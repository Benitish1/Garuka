export type Role = 'passenger' | 'driver' | 'staff' | 'admin';
export type TransportType = 'bus' | 'moto_taxi' | 'taxi' | 'train' | 'boat' | 'other';
export const VEHICLE_TYPES: TransportType[] = ['bus', 'moto_taxi', 'taxi', 'train', 'boat', 'other'];

export interface Vehicle {
  id: string;
  plate: string;
  type: TransportType;
  company: string | null;
}

export interface User {
  id: string;
  phone: string;
  name: string | null;
  photoUrl: string | null;
  role: Role | null;
  language: string;
  trustScore: number;
  stationId: string | null;
  vehicle: Vehicle | null;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}
