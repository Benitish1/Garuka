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

export interface Photo {
  id: string;
  url?: string;
  thumbUrl: string;
}

export interface GeoPoint {
  lat: number;
  lng: number;
}

export type ReportStatus = 'open' | 'returned' | 'closed';

interface ReportBase {
  id: string;
  clientId: string;
  category: string;
  categoryOther: string | null;
  description: string | null;
  color: string | null;
  brand: string | null;
  photos: Photo[];
  tripType: string;
  plate: string | null;
  route: string;
  location: GeoPoint | null;
  status: ReportStatus;
  createdAt: string;
}

export interface LostReport extends ReportBase {
  kind: 'lost';
  marks: string | null;
  lostAt: string;
  secretDetail: string | null;
  matchCount: number;
}

export interface FoundReport extends ReportBase {
  kind: 'found';
  foundAt: string;
  vehicleId: string | null;
  station: { id: string; name: string } | null;
  itemLocation: 'with_finder' | 'handover_point';
  handoverStation: { id: string; name: string } | null;
  privateNote: string | null;
}

export type Report = LostReport | FoundReport;

export interface Station {
  id: string;
  name: string;
  kind: string;
  hours: string | null;
  contact: string | null;
  lat: number;
  lng: number;
  distanceM: number | null;
}

/** What anyone may see of a found item (FR-13). */
export interface PublicFound {
  kind: 'found';
  id: string;
  category: string;
  categoryOther: string | null;
  photos: Photo[];
  photosHidden: boolean;
  tripType: string;
  route: string;
  approxLocation: GeoPoint | null;
  foundOn: string; // YYYY-MM-DD
  handoverStation: { id: string; name: string } | null;
  status: ReportStatus;
}

export interface Match {
  id: string;
  lostId: string;
  score: number;
  level: 'strong' | 'possible';
  reasons: string[];
  status: 'suggested' | 'claimed';
  createdAt: string;
  found: PublicFound;
}
