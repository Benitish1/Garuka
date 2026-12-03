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

export type ReportStatus = 'open' | 'returned' | 'closed' | 'removed';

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

export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'locked' | 'withdrawn' | 'returned';
export type ClaimAction = 'answer_question' | 'ask_question' | 'check_answer' | 'choose_handover' | 'accept_handover' | 'collect_item' | 'hand_over';

export interface ClaimSummary {
  id: string;
  role: 'owner' | 'verifier';
  status: ClaimStatus;
  needsAction: ClaimAction | null;
  updatedAt: string;
  category: string;
  categoryOther: string | null;
  thumb: string | null;
}

export interface Claim {
  id: string;
  role: 'owner' | 'verifier';
  /** FR-37: for the owner, how many items the finder has returned; null otherwise. */
  finderTrust: number | null;
  status: ClaimStatus;
  attempts: number;
  attemptsLeft: number;
  rejectReason: string | null;
  needsAction: ClaimAction | null;
  /** Public view before approval (owner); full details for the verifier or after approval. */
  found: Partial<FoundReport> & PublicFound;
  lost: {
    id: string; category: string; categoryOther: string | null; description: string | null; color: string | null; brand: string | null;
    marks: string | null; photos: Photo[]; tripType: string; plate: string | null; route: string; lostAt: string; secretDetail: string | null;
  };
  questions: { id: string; question: string; answer: string | null; verdict: 'correct' | 'incorrect' | null; createdAt: string; answeredAt: string | null }[];
  handover: null | {
    station: (Pick<Station, 'id' | 'name' | 'kind' | 'hours' | 'contact' | 'lat' | 'lng'>) | null;
    note: string | null;
    proposedByMe: boolean;
    accepted: boolean;
    code: string | null;
    confirmedAt: string | null;
    confirmMethod: 'code' | 'owner' | null;
  };
  phone: { available: boolean; iShare: boolean; otherShares: boolean; otherPhone: string | null };
}

export interface ChatMessage {
  id: string;
  body: string;
  createdAt: string;
  from: 'me' | 'owner' | 'finder';
}
