import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  FIELD_LIMITS,
  ITEM_CATEGORIES,
  SAMPLE_DATASET,
  type AIMatchEvaluation,
  type ItemCategory,
  type ItemStatus,
  type ItemType,
  type LostFoundItem,
  type MatchRecord,
  type MatchStatus,
  type NotificationType,
  type RecoveryMessage,
  type UserNotification,
  type UserProfile,
  type VerificationVerdict,
} from '../types/lostFound';
import { db, handleFirestoreError, OperationType } from './firebase';

function clip(value: string | undefined | null, maxLen: number): string {
  return (value ?? '').trim().slice(0, maxLen);
}

function makeDocId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function generateHandoffCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'REC-';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function validCategory(cat: string): ItemCategory {
  return (ITEM_CATEGORIES as string[]).includes(cat) ? (cat as ItemCategory) : 'Other';
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existing = snap.data() as UserProfile;
      return existing;
    }
    const payload = {
      uid: user.uid,
      displayName: clip(user.displayName || user.email?.split('@')[0] || 'Member', FIELD_LIMITS.displayName),
      email: clip(user.email || '', 160),
      photoURL: clip(user.photoURL || '', 500),
      seededDemo: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, payload);
    return {
      uid: payload.uid,
      displayName: payload.displayName,
      email: payload.email,
      photoURL: payload.photoURL,
      seededDemo: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function createLostFoundItem(
  user: User,
  input: {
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
    privateClues?: string;
  }
): Promise<LostFoundItem> {
  const itemId = makeDocId('item');
  const path = `items/${itemId}`;
  const itemRef = doc(db, 'items', itemId);

  const sanitized = {
    reporterId: user.uid,
    reporterName: clip(user.displayName || user.email?.split('@')[0] || 'Member', FIELD_LIMITS.displayName),
    type: input.type,
    title: clip(input.title, FIELD_LIMITS.title),
    category: validCategory(input.category),
    description: clip(input.description, FIELD_LIMITS.description),
    locationName: clip(input.locationName, FIELD_LIMITS.locationName),
    locationZone: clip(input.locationZone || 'General', FIELD_LIMITS.locationZone),
    lat: Number.isFinite(input.lat) ? Math.max(-90, Math.min(90, input.lat)) : 37.78,
    lng: Number.isFinite(input.lng) ? Math.max(-180, Math.min(180, input.lng)) : -122.41,
    occurredAt: clip(input.occurredAt || new Date().toISOString(), FIELD_LIMITS.occurredAt),
    imageUrl: clip(input.imageUrl, FIELD_LIMITS.imageUrl),
    brand: clip(input.brand || 'Unknown', FIELD_LIMITS.brand),
    primaryColor: clip(input.primaryColor || 'Unspecified', FIELD_LIMITS.primaryColor),
    material: clip(input.material || 'Unspecified', FIELD_LIMITS.material),
    distinguishingMarks: clip(input.distinguishingMarks, FIELD_LIMITS.distinguishingMarks),
    condition: clip(input.condition || 'Good', FIELD_LIMITS.condition),
    status: 'open' as ItemStatus,
    visibility: 'public' as const,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(itemRef, sanitized);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const trimmedClues = clip(input.privateClues, FIELD_LIMITS.privateClues);
  if (trimmedClues) {
    const cluePath = `items/${itemId}/private/clues`;
    try {
      await setDoc(doc(db, 'items', itemId, 'private', 'clues'), {
        itemId,
        ownerId: user.uid,
        clues: trimmedClues,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, cluePath);
    }
  }

  return {
    id: itemId,
    ...sanitized,
  };
}

export async function getPrivateCluesForItem(itemId: string): Promise<string> {
  const path = `items/${itemId}/private/clues`;
  try {
    const snap = await getDoc(doc(db, 'items', itemId, 'private', 'clues'));
    if (!snap.exists()) return '';
    return String(snap.data().clues || '');
  } catch {
    // Non-owner reads are intentionally denied by security rules; return empty string gracefully.
    return '';
  }
}

export async function updateItemStatus(itemId: string, status: ItemStatus): Promise<void> {
  const path = `items/${itemId}`;
  try {
    await updateDoc(doc(db, 'items', itemId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteItemReport(itemId: string): Promise<void> {
  const path = `items/${itemId}`;
  try {
    await deleteDoc(doc(db, 'items', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createMatchWithNotifications(
  user: User,
  lostItem: LostFoundItem,
  foundItem: LostFoundItem,
  evaluation: AIMatchEvaluation
): Promise<MatchRecord> {
  const matchId = makeDocId('match');
  const matchPath = `matches/${matchId}`;
  const participants =
    lostItem.reporterId === foundItem.reporterId
      ? [lostItem.reporterId]
      : [lostItem.reporterId, foundItem.reporterId];

  const cleanQuestions = (evaluation.verificationQuestions || [])
    .map((q) => clip(q, 290))
    .filter(Boolean)
    .slice(0, 5);
  const cleanDiscrepancies = (evaluation.discrepancies || [])
    .map((d) => clip(d, 240))
    .filter(Boolean)
    .slice(0, 5);

  const matchPayload = {
    lostItemId: lostItem.id,
    foundItemId: foundItem.id,
    lostOwnerId: lostItem.reporterId,
    foundOwnerId: foundItem.reporterId,
    participants,
    lostItemTitle: clip(lostItem.title, FIELD_LIMITS.title),
    foundItemTitle: clip(foundItem.title, FIELD_LIMITS.title),
    lostImageUrl: clip(lostItem.imageUrl, FIELD_LIMITS.imageUrl),
    foundImageUrl: clip(foundItem.imageUrl, FIELD_LIMITS.imageUrl),
    status: 'pending_verification' as MatchStatus,
    overallConfidence: Math.max(0, Math.min(100, Math.round(evaluation.overallConfidence))),
    visualScore: Math.max(0, Math.min(100, Math.round(evaluation.visualScore))),
    descriptionScore: Math.max(0, Math.min(100, Math.round(evaluation.descriptionScore))),
    locationScore: Math.max(0, Math.min(100, Math.round(evaluation.locationScore))),
    timeScore: Math.max(0, Math.min(100, Math.round(evaluation.timeScore))),
    distanceMeters:
      typeof evaluation.distanceMeters === 'number'
        ? Math.max(-1, Math.min(500000, Math.round(evaluation.distanceMeters)))
        : -1,
    timeDeltaHours:
      typeof evaluation.timeDeltaHours === 'number'
        ? Math.max(-10000, Math.min(10000, Number(evaluation.timeDeltaHours.toFixed(1))))
        : 0,
    reasoning: clip(evaluation.reasoning, FIELD_LIMITS.reasoning),
    discrepancies: cleanDiscrepancies,
    verificationQuestions: cleanQuestions,
    claimantAnswers: [] as string[],
    verificationVerdict: 'pending' as VerificationVerdict,
    verificationConfidence: 0,
    verificationSummary: '',
    handoffLocation: '',
    handoffTime: '',
    handoffCode: '',
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'matches', matchId), matchPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, matchPath);
  }

  // Mark user's own open items as matched
  if (lostItem.reporterId === user.uid && lostItem.status === 'open') {
    await updateItemStatus(lostItem.id, 'matched').catch(() => undefined);
  }
  if (foundItem.reporterId === user.uid && foundItem.status === 'open') {
    await updateItemStatus(foundItem.id, 'matched').catch(() => undefined);
  }

  // Create autonomous notifications for participants
  for (const recipientId of participants) {
    await createNotification({
      recipientId,
      senderId: user.uid,
      matchId,
      itemId: recipientId === lostItem.reporterId ? lostItem.id : foundItem.id,
      type: 'match_found',
      title: `Potential ${matchPayload.overallConfidence}% match identified`,
      body: `"${matchPayload.lostItemTitle}" matched with "${matchPayload.foundItemTitle}". Answer ${cleanQuestions.length} verification questions to confirm ownership.`,
    });
  }

  return {
    id: matchId,
    ...matchPayload,
  };
}

export async function createNotification(input: {
  recipientId: string;
  senderId: string;
  matchId: string;
  itemId: string;
  type: NotificationType;
  title: string;
  body: string;
}): Promise<void> {
  const notifId = makeDocId('notif');
  const path = `notifications/${notifId}`;
  try {
    await setDoc(doc(db, 'notifications', notifId), {
      recipientId: input.recipientId,
      senderId: input.senderId,
      matchId: input.matchId,
      itemId: input.itemId,
      type: input.type,
      title: clip(input.title, FIELD_LIMITS.notificationTitle),
      body: clip(input.body, FIELD_LIMITS.notificationBody),
      read: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  const path = `notifications/${notificationId}`;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      read: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveVerificationOutcome(
  user: User,
  match: MatchRecord,
  payload: {
    claimantAnswers: string[];
    verdict: 'verified' | 'needs_review' | 'rejected';
    confidence: number;
    summary: string;
    recommendedHandoffLocation: string;
  }
): Promise<void> {
  const path = `matches/${match.id}`;
  const nextStatus: MatchStatus =
    payload.verdict === 'verified'
      ? 'verified'
      : payload.verdict === 'needs_review'
        ? 'needs_review'
        : 'pending_verification';

  const handoffCode = payload.verdict === 'verified' ? match.handoffCode || generateHandoffCode() : '';
  const handoffLocation =
    payload.verdict === 'verified'
      ? clip(payload.recommendedHandoffLocation, FIELD_LIMITS.handoffLocation)
      : match.handoffLocation;

  try {
    await updateDoc(doc(db, 'matches', match.id), {
      claimantAnswers: payload.claimantAnswers.map((a) => clip(a, 490)).slice(0, 5),
      verificationVerdict: payload.verdict,
      verificationConfidence: Math.max(0, Math.min(100, Math.round(payload.confidence))),
      verificationSummary: clip(payload.summary, FIELD_LIMITS.verificationSummary),
      status: nextStatus,
      handoffLocation,
      handoffCode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  for (const recipientId of match.participants) {
    await createNotification({
      recipientId,
      senderId: user.uid,
      matchId: match.id,
      itemId: match.lostItemId,
      type: payload.verdict === 'verified' ? 'ownership_verified' : 'verification_ready',
      title:
        payload.verdict === 'verified'
          ? `Ownership verified · Code ${handoffCode}`
          : payload.verdict === 'needs_review'
            ? 'Verification submitted for finder review'
            : 'Additional verification details needed',
      body: clip(payload.summary, FIELD_LIMITS.notificationBody),
    });
  }
}

export async function finderOverrideVerification(
  user: User,
  match: MatchRecord,
  approve: boolean,
  note: string,
  handoffLocation: string
): Promise<void> {
  const path = `matches/${match.id}`;
  const handoffCode = approve ? match.handoffCode || generateHandoffCode() : '';
  try {
    await updateDoc(doc(db, 'matches', match.id), {
      verificationVerdict: approve ? 'verified' : 'rejected',
      verificationSummary: clip(note, FIELD_LIMITS.verificationSummary),
      status: approve ? 'verified' : 'dismissed',
      handoffLocation: approve ? clip(handoffLocation, FIELD_LIMITS.handoffLocation) : match.handoffLocation,
      handoffCode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  for (const recipientId of match.participants) {
    await createNotification({
      recipientId,
      senderId: user.uid,
      matchId: match.id,
      itemId: match.foundItemId,
      type: approve ? 'ownership_verified' : 'verification_ready',
      title: approve ? `Finder approved claim · Code ${handoffCode}` : 'Match declined by finder',
      body: clip(note, FIELD_LIMITS.notificationBody),
    });
  }
}

export async function scheduleMatchHandoff(
  user: User,
  match: MatchRecord,
  handoffLocation: string,
  handoffTime: string
): Promise<void> {
  const path = `matches/${match.id}`;
  const code = match.handoffCode || generateHandoffCode();
  try {
    await updateDoc(doc(db, 'matches', match.id), {
      handoffLocation: clip(handoffLocation, FIELD_LIMITS.handoffLocation),
      handoffTime: clip(handoffTime, FIELD_LIMITS.handoffTime),
      handoffCode: code,
      status: 'handoff_scheduled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  for (const recipientId of match.participants) {
    await createNotification({
      recipientId,
      senderId: user.uid,
      matchId: match.id,
      itemId: match.lostItemId,
      type: 'handoff_scheduled',
      title: `Handoff scheduled · ${code}`,
      body: `Meet at ${clip(handoffLocation, 120)} (${clip(handoffTime, 80)}). Share release code ${code} at pickup.`,
    });
  }
}

export async function completeMatchRecovery(user: User, match: MatchRecord): Promise<void> {
  const path = `matches/${match.id}`;
  try {
    await updateDoc(doc(db, 'matches', match.id), {
      status: 'recovered',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  // Update reporter-owned items to recovered
  if (match.lostOwnerId === user.uid) {
    await updateItemStatus(match.lostItemId, 'recovered').catch(() => undefined);
  }
  if (match.foundOwnerId === user.uid) {
    await updateItemStatus(match.foundItemId, 'recovered').catch(() => undefined);
  }

  for (const recipientId of match.participants) {
    await createNotification({
      recipientId,
      senderId: user.uid,
      matchId: match.id,
      itemId: match.lostItemId,
      type: 'item_recovered',
      title: `Item recovered: ${clip(match.lostItemTitle, 90)}`,
      body: 'Handoff release code confirmed and case closed cleanly.',
    });
  }
}

export async function dismissMatchCandidate(matchId: string): Promise<void> {
  const path = `matches/${matchId}`;
  try {
    await updateDoc(doc(db, 'matches', matchId), {
      status: 'dismissed',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function postRecoveryMessage(
  user: User,
  matchId: string,
  role: 'owner' | 'finder' | 'agent',
  body: string
): Promise<void> {
  const msgId = makeDocId('msg');
  const path = `matches/${matchId}/messages/${msgId}`;
  try {
    await setDoc(doc(db, 'matches', matchId, 'messages', msgId), {
      matchId,
      senderId: user.uid,
      senderName:
        role === 'agent'
          ? 'Reclaim Recovery Coordinator'
          : clip(user.displayName || user.email?.split('@')[0] || 'Member', FIELD_LIMITS.displayName),
      role,
      body: clip(body, FIELD_LIMITS.messageBody),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function seedSampleCases(user: User): Promise<LostFoundItem[]> {
  const created: LostFoundItem[] = [];
  const now = Date.now();

  for (const sample of SAMPLE_DATASET) {
    const occurredAt = new Date(now - sample.hoursAgo * 60 * 60 * 1000).toISOString();
    const item = await createLostFoundItem(user, {
      type: sample.type,
      title: sample.title,
      category: sample.category,
      description: sample.description,
      locationName: sample.locationName,
      locationZone: sample.locationZone,
      lat: sample.lat,
      lng: sample.lng,
      occurredAt,
      imageUrl: sample.imageUrl,
      brand: sample.brand,
      primaryColor: sample.primaryColor,
      material: sample.material,
      distinguishingMarks: sample.distinguishingMarks,
      condition: sample.condition,
      privateClues: sample.privateClues,
    });
    created.push(item);
  }

  const userPath = `users/${user.uid}`;
  try {
    await updateDoc(doc(db, 'users', user.uid), {
      seededDemo: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, userPath);
  }

  return created;
}

export function subscribePublicItems(
  onData: (items: LostFoundItem[]) => void
): () => void {
  const path = 'items';
  const q = query(collection(db, path), where('visibility', '==', 'public'), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<LostFoundItem, 'id'>) }))
        .sort((a, b) => Date.parse(b.occurredAt || '') - Date.parse(a.occurredAt || ''));
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeUserMatches(
  uid: string,
  onData: (matches: MatchRecord[]) => void
): () => void {
  const path = 'matches';
  const q = query(collection(db, path), where('participants', 'array-contains', uid), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<MatchRecord, 'id'>) }))
        .sort((a, b) => b.overallConfidence - a.overallConfidence);
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeUserNotifications(
  uid: string,
  onData: (notifications: UserNotification[]) => void
): () => void {
  const path = 'notifications';
  const q = query(collection(db, path), where('recipientId', '==', uid), limit(40));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<UserNotification, 'id'>) }))
        .sort((a, b) => {
          const aTime = (a.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
          const bTime = (b.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
          return bTime - aTime;
        });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export function subscribeMatchMessages(
  matchId: string,
  onData: (messages: RecoveryMessage[]) => void
): () => void {
  const path = `matches/${matchId}/messages`;
  const q = query(collection(db, 'matches', matchId, 'messages'), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<RecoveryMessage, 'id'>) }))
        .sort((a, b) => {
          const aTime = (a.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
          const bTime = (b.createdAt as { toMillis?: () => number })?.toMillis?.() ?? 0;
          return aTime - bTime;
        });
      onData(list);
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  );
}

export async function fetchOpenOppositeItems(type: ItemType): Promise<LostFoundItem[]> {
  const targetType: ItemType = type === 'lost' ? 'found' : 'lost';
  const path = 'items';
  try {
    const q = query(
      collection(db, path),
      where('visibility', '==', 'public'),
      where('type', '==', targetType),
      where('status', 'in', ['open', 'matched']),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<LostFoundItem, 'id'>) }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
