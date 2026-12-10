export type ItemType = 'lost' | 'found';

export type ItemCategory =
  | 'Electronics'
  | 'Bags & Luggage'
  | 'Keys & Cards'
  | 'Jewelry & Watches'
  | 'Documents'
  | 'Clothing & Accessories'
  | 'Other';

export type ItemStatus = 'open' | 'matched' | 'recovered' | 'archived';

export type MatchStatus =
  | 'pending_verification'
  | 'needs_review'
  | 'verified'
  | 'handoff_scheduled'
  | 'recovered'
  | 'dismissed';

export type VerificationVerdict = 'pending' | 'verified' | 'needs_review' | 'rejected';

export type NotificationType =
  | 'match_found'
  | 'verification_ready'
  | 'ownership_verified'
  | 'handoff_scheduled'
  | 'item_recovered';

export const ITEM_CATEGORIES: ItemCategory[] = [
  'Electronics',
  'Bags & Luggage',
  'Keys & Cards',
  'Jewelry & Watches',
  'Documents',
  'Clothing & Accessories',
  'Other',
];

// Synchronized verbatim with firebase-blueprint.json maxLength boundaries
export const FIELD_LIMITS = {
  displayName: 100,
  title: 120,
  description: 1000,
  locationName: 160,
  locationZone: 80,
  occurredAt: 40,
  imageUrl: 300,
  brand: 80,
  primaryColor: 60,
  material: 80,
  distinguishingMarks: 300,
  condition: 60,
  privateClues: 600,
  reasoning: 1000,
  verificationSummary: 1000,
  handoffLocation: 200,
  handoffTime: 120,
  handoffCode: 24,
  messageBody: 800,
  notificationTitle: 140,
  notificationBody: 400,
} as const;

export interface LocationPreset {
  id: string;
  name: string;
  zone: string;
  lat: number;
  lng: number;
  safeDesk: string;
}

export const PRESET_LOCATIONS: LocationPreset[] = [
  {
    id: 'north-library',
    name: 'North Library · 3rd Floor Study Commons',
    zone: 'Academic District',
    lat: 37.7819,
    lng: -122.4089,
    safeDesk: 'North Library Main Circulation Desk (Ground Floor)',
  },
  {
    id: 'library-receiving',
    name: 'North Library · Ground Floor Security Desk',
    zone: 'Academic District',
    lat: 37.7822,
    lng: -122.4085,
    safeDesk: 'North Library Security & Lost Property Counter',
  },
  {
    id: 'transit-cafe',
    name: 'Central Transit Hub · Concourse B Cafe',
    zone: 'Central Transit',
    lat: 37.7897,
    lng: -122.4014,
    safeDesk: 'Central Transit Information & Lost Property Booth',
  },
  {
    id: 'transit-desk',
    name: 'Central Transit Hub · Platform 4 Kiosk',
    zone: 'Central Transit',
    lat: 37.7902,
    lng: -122.4009,
    safeDesk: 'Central Transit Station Master Office (Concourse A)',
  },
  {
    id: 'civic-park',
    name: 'Civic Plaza · East Pavilion & Courtyard',
    zone: 'Civic Center',
    lat: 37.7793,
    lng: -122.4193,
    safeDesk: 'Civic Hall Security Reception Desk',
  },
  {
    id: 'civic-hall',
    name: 'Civic Hall · South Entrance Check-In',
    zone: 'Civic Center',
    lat: 37.7797,
    lng: -122.4188,
    safeDesk: 'Civic Hall Main Concierge Desk',
  },
  {
    id: 'student-union',
    name: 'West Union · Terrace Lounge',
    zone: 'West Campus',
    lat: 37.7765,
    lng: -122.4141,
    safeDesk: 'West Union Welcome Center Desk',
  },
  {
    id: 'terminal-2',
    name: 'Metro Airport · Terminal 2 Gate B14',
    zone: 'Airport Corridor',
    lat: 37.7689,
    lng: -122.3932,
    safeDesk: 'Terminal 2 Arrivals Lost Property Office',
  },
];

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  seededDemo: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface LostFoundItem {
  id: string;
  reporterId: string;
  reporterName: string;
  type: ItemType;
  title: string;
  category: ItemCategory;
  description: string;
  locationName: string;
  locationZone: string;
  lat: number;
  lng: number;
  occurredAt: string;
  imageUrl: string;
  brand: string;
  primaryColor: string;
  material: string;
  distinguishingMarks: string;
  condition: string;
  status: ItemStatus;
  visibility: 'public';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MatchRecord {
  id: string;
  lostItemId: string;
  foundItemId: string;
  lostOwnerId: string;
  foundOwnerId: string;
  participants: string[];
  lostItemTitle: string;
  foundItemTitle: string;
  lostImageUrl: string;
  foundImageUrl: string;
  status: MatchStatus;
  overallConfidence: number;
  visualScore: number;
  descriptionScore: number;
  locationScore: number;
  timeScore: number;
  distanceMeters: number;
  timeDeltaHours: number;
  reasoning: string;
  discrepancies: string[];
  verificationQuestions: string[];
  claimantAnswers: string[];
  verificationVerdict: VerificationVerdict;
  verificationConfidence: number;
  verificationSummary: string;
  handoffLocation: string;
  handoffTime: string;
  handoffCode: string;
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RecoveryMessage {
  id: string;
  matchId: string;
  senderId: string;
  senderName: string;
  role: 'owner' | 'finder' | 'agent';
  body: string;
  createdAt?: unknown;
}

export interface UserNotification {
  id: string;
  recipientId: string;
  senderId: string;
  matchId: string;
  itemId: string;
  type: NotificationType;
  title: string;
  body: string;
  read: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AIItemAnalysis {
  title: string;
  category: ItemCategory;
  description: string;
  brand: string;
  primaryColor: string;
  material: string;
  distinguishingMarks: string;
  condition: string;
  suggestedPrivateClues: string[];
}

export interface AIMatchEvaluation {
  candidateId: string;
  overallConfidence: number;
  visualScore: number;
  descriptionScore: number;
  locationScore: number;
  timeScore: number;
  distanceMeters: number | null;
  timeDeltaHours: number | null;
  reasoning: string;
  discrepancies: string[];
  verificationQuestions: string[];
}

export interface AIVerificationResult {
  verdict: 'verified' | 'needs_review' | 'rejected';
  confidence: number;
  summary: string;
  questionEvaluations: Array<{
    question: string;
    status: 'pass' | 'partial' | 'fail';
    note: string;
  }>;
  recommendedHandoffLocation: string;
  recommendedHandoffNote: string;
}

export interface AIRecoveryPlan {
  suggestedLocation: string;
  suggestedWindow: string;
  draftMessage: string;
  safetyChecklist: string[];
}

export const SAMPLE_DATASET = [
  {
    type: 'lost' as ItemType,
    title: 'Charcoal Waxed Canvas Commuter Backpack',
    category: 'Bags & Luggage' as ItemCategory,
    description:
      'Left my charcoal waxed canvas backpack with dual tan leather buckle straps and brass rivets at the quiet oak study tables. Contains a blue linen notebook and a USB-C charger inside the front pocket.',
    locationName: 'North Library · 3rd Floor Study Commons',
    locationZone: 'Academic District',
    lat: 37.7819,
    lng: -122.4089,
    hoursAgo: 18,
    imageUrl: '/src/assets/images/item_backpack_lost_1796885396048.jpg',
    brand: 'Northfield Canvas',
    primaryColor: 'Charcoal Gray & Tan',
    material: 'Waxed canvas and tan leather',
    distinguishingMarks: 'Dual brass buckle straps, chalky patina on front flap, leather bottom base',
    condition: 'Gently worn',
    privateClues: '',
  },
  {
    type: 'found' as ItemType,
    title: 'Dark Gray Canvas Flap Backpack with Leather Straps',
    category: 'Bags & Luggage' as ItemCategory,
    description:
      'Turned in at the receiving counter after closing sweep in the study wing. Waxed charcoal canvas pack with tan leather buckle straps, brass hardware, and light scuffs across the top flap.',
    locationName: 'North Library · Ground Floor Security Desk',
    locationZone: 'Academic District',
    lat: 37.7822,
    lng: -122.4085,
    hoursAgo: 15,
    imageUrl: '/src/assets/images/item_backpack_found_1796885350425.jpg',
    brand: 'Unknown',
    primaryColor: 'Charcoal Gray & Tan',
    material: 'Waxed canvas and tan leather',
    distinguishingMarks: 'Scuff marks on top flap, brass roller buckles, sewn front patch',
    condition: 'Gently used',
    privateClues:
      'Inside the front snap pocket is a dark blue linen notebook with a black gel pen clipped to the cover and a coiled USB-C charger.',
  },
  {
    type: 'lost' as ItemType,
    title: 'Matte Silver Over-Ear Wireless Headphones & Zip Case',
    category: 'Electronics' as ItemCategory,
    description:
      'Forgotten beside the window table before boarding the evening commuter train. Matte silver over-ear wireless headphones with gray cushioned earcups and a charcoal woven zip travel case holding a black USB-C cable.',
    locationName: 'Central Transit Hub · Concourse B Cafe',
    locationZone: 'Central Transit',
    lat: 37.7897,
    lng: -122.4014,
    hoursAgo: 11,
    imageUrl: '/src/assets/images/item_headphones_lost_1796885359076.jpg',
    brand: 'Acoustic Studio Silver',
    primaryColor: 'Matte Silver & Charcoal',
    material: 'Brushed aluminum, matte polymer, woven fabric case',
    distinguishingMarks: 'Fine circular scuffs along the outer rim of the silver earcup, fabric zip pull on dark gray case',
    condition: 'Used with minor rim scratches',
    privateClues: '',
  },
  {
    type: 'found' as ItemType,
    title: 'Silver Wireless Headphones in Dark Fabric Travel Case',
    category: 'Electronics' as ItemCategory,
    description:
      'Recovered by transit staff near the Concourse B seating benches and logged at Platform 4 kiosk. Matte silver wireless over-ear headphones paired with a dark charcoal woven travel case.',
    locationName: 'Central Transit Hub · Platform 4 Kiosk',
    locationZone: 'Central Transit',
    lat: 37.7902,
    lng: -122.4009,
    hoursAgo: 9,
    imageUrl: '/src/assets/images/item_headphones_found_1796885393648.jpg',
    brand: 'Silver Series',
    primaryColor: 'Silver & Dark Gray',
    material: 'Metal headband and dark fabric zip case',
    distinguishingMarks: 'Small surface scuffs on the silver earcup shell, fabric ribbon zipper pull tab on case',
    condition: 'Good, minor scuffs',
    privateClues:
      'Inside the case divider is a black velcro-tied USB-C cable and a dual-prong flight adapter. Device pairing name begins with Maya.',
  },
  {
    type: 'lost' as ItemType,
    title: 'Brushed Steel Automatic Watch with Navy Dial',
    category: 'Jewelry & Watches' as ItemCategory,
    description:
      'Slipped off my wrist near the East Pavilion courtyard benches. Brushed stainless steel analog watch with a deep navy blue dial, silver baton markers, date window, and brown stitched leather strap.',
    locationName: 'Civic Plaza · East Pavilion & Courtyard',
    locationZone: 'Civic Center',
    lat: 37.7793,
    lng: -122.4193,
    hoursAgo: 28,
    imageUrl: '/src/assets/images/item_watch_lost_1796885351906.jpg',
    brand: 'Heritage Automatic',
    primaryColor: 'Navy Blue, Silver & Brown',
    material: 'Brushed stainless steel and stitched leather strap',
    distinguishingMarks: 'Fine hairline scratches around the upper brushed bezel, well-creased brown leather strap',
    condition: 'Worn patina',
    privateClues: '',
  },
  {
    type: 'found' as ItemType,
    title: 'Silver Analog Wristwatch with Blue Face & Brown Leather Band',
    category: 'Jewelry & Watches' as ItemCategory,
    description:
      'Handed in at the Civic Hall south reception desk by a park visitor. Stainless steel wristwatch with a dark navy blue dial, date window, and distressed cognac brown leather strap with contrast stitching.',
    locationName: 'Civic Hall · South Entrance Check-In',
    locationZone: 'Civic Center',
    lat: 37.7797,
    lng: -122.4188,
    hoursAgo: 25,
    imageUrl: '/src/assets/images/item_watch_found_1796885357504.jpg',
    brand: 'Mechanical Analog',
    primaryColor: 'Navy Blue & Cognac Brown',
    material: 'Stainless steel and leather',
    distinguishingMarks: 'Bezel has fine daily-wear scratches, fourth buckle hole on the leather strap shows heaviest creasing',
    condition: 'Well-worn patina',
    privateClues:
      'Caseback has a faint date engraving reading Nov 2021 and the fourth sizing hole on the leather strap is visibly darkened.',
  },
];
