import type {
  AIItemAnalysis,
  AIMatchEvaluation,
  AIRecoveryPlan,
  AIVerificationResult,
  LostFoundItem,
} from '../types/lostFound';

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed with status ${res.status}`);
  }
  return data as T;
}

export async function uploadItemImage(dataUrl: string): Promise<string> {
  const result = await postJson<{ url: string }>('/api/uploads', { dataUrl });
  return result.url;
}

export async function analyzeItemWithAI(payload: {
  imageDataUrl?: string;
  imageUrl?: string;
  notes?: string;
  type: 'lost' | 'found';
}): Promise<AIItemAnalysis> {
  return postJson<AIItemAnalysis>('/api/ai/analyze-item', payload);
}

function toApiItem(item: LostFoundItem, privateClues?: string) {
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    category: item.category,
    description: item.description,
    locationName: item.locationName,
    locationZone: item.locationZone,
    lat: item.lat,
    lng: item.lng,
    occurredAt: item.occurredAt,
    imageUrl: item.imageUrl,
    attributes: {
      brand: item.brand,
      primaryColor: item.primaryColor,
      material: item.material,
      distinguishingMarks: item.distinguishingMarks,
      condition: item.condition,
    },
    privateClues: privateClues || '',
  };
}

export async function runAIMatching(
  sourceItem: LostFoundItem,
  candidates: LostFoundItem[]
): Promise<AIMatchEvaluation[]> {
  const result = await postJson<{ evaluations: AIMatchEvaluation[] }>('/api/ai/match', {
    sourceItem: toApiItem(sourceItem),
    candidates: candidates.map((c) => toApiItem(c)),
  });
  return result.evaluations || [];
}

export async function verifyOwnershipWithAI(payload: {
  lostItem: LostFoundItem;
  foundItem: LostFoundItem;
  privateClues?: string;
  verificationQuestions: string[];
  claimantAnswers: string[];
}): Promise<AIVerificationResult> {
  return postJson<AIVerificationResult>('/api/ai/verify-ownership', {
    lostItem: toApiItem(payload.lostItem),
    foundItem: toApiItem(payload.foundItem, payload.privateClues),
    privateClues: payload.privateClues || '',
    verificationQuestions: payload.verificationQuestions,
    claimantAnswers: payload.claimantAnswers,
  });
}

export async function generateRecoveryPlanWithAI(payload: {
  lostItem: LostFoundItem;
  foundItem: LostFoundItem;
  status: string;
  userPrompt?: string;
}): Promise<AIRecoveryPlan> {
  return postJson<AIRecoveryPlan>('/api/ai/recovery-plan', {
    lostItem: toApiItem(payload.lostItem),
    foundItem: toApiItem(payload.foundItem),
    status: payload.status,
    userPrompt: payload.userPrompt,
  });
}
