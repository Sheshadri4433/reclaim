import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';

const uploadsDir = path.resolve(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

function getGenAIClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastError = err;
      const status = (err as { status?: number })?.status;
      const retryable = status === 429 || (typeof status === 'number' && status >= 500);
      if (!retryable || attempt === maxRetries) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function parseDataUrl(dataUrl: string): { mimeType: string; data: string } | null {
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!match) return null;
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  return { mimeType, data: match[2] };
}

function loadLocalImagePart(imageUrl?: string | null): { inlineData: { mimeType: string; data: string } } | null {
  if (!imageUrl || typeof imageUrl !== 'string') return null;

  if (imageUrl.startsWith('data:image/')) {
    const parsed = parseDataUrl(imageUrl);
    return parsed ? { inlineData: parsed } : null;
  }

  let resolvedPath: string | null = null;

  if (imageUrl.startsWith('/api/uploads/')) {
    const filename = imageUrl.slice('/api/uploads/'.length);
    if (/^[a-zA-Z0-9_\-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
      const candidate = path.resolve(uploadsDir, filename);
      if (candidate.startsWith(uploadsDir + path.sep) && fs.existsSync(candidate)) {
        resolvedPath = candidate;
      }
    }
  } else if (imageUrl.startsWith('/src/assets/images/')) {
    const filename = imageUrl.slice('/src/assets/images/'.length);
    if (/^[a-zA-Z0-9_\-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
      const srcBase = path.resolve(__dirname, 'src/assets/images');
      const distBase = path.resolve(__dirname, 'dist/src/assets/images');
      const srcCandidate = path.resolve(srcBase, filename);
      const distCandidate = path.resolve(distBase, filename);
      if (srcCandidate.startsWith(srcBase + path.sep) && fs.existsSync(srcCandidate)) {
        resolvedPath = srcCandidate;
      } else if (distCandidate.startsWith(distBase + path.sep) && fs.existsSync(distCandidate)) {
        resolvedPath = distCandidate;
      }
    }
  }

  if (!resolvedPath) return null;

  const ext = path.extname(resolvedPath).toLowerCase();
  const mimeType =
    ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
  const data = fs.readFileSync(resolvedPath).toString('base64');
  return { inlineData: { mimeType, data } };
}

function haversineMeters(lat1?: number, lng1?: number, lat2?: number, lng2?: number): number | null {
  if (
    typeof lat1 !== 'number' ||
    typeof lng1 !== 'number' ||
    typeof lat2 !== 'number' ||
    typeof lng2 !== 'number' ||
    Number.isNaN(lat1) ||
    Number.isNaN(lng1) ||
    Number.isNaN(lat2) ||
    Number.isNaN(lng2)
  ) {
    return null;
  }
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function computeTimeDeltaHours(lostIso?: string, foundIso?: string): number | null {
  if (!lostIso || !foundIso) return null;
  const lostMs = Date.parse(lostIso);
  const foundMs = Date.parse(foundIso);
  if (Number.isNaN(lostMs) || Number.isNaN(foundMs)) return null;
  return Number(((foundMs - lostMs) / (1000 * 60 * 60)).toFixed(1));
}

function formatApiError(err: unknown): { status: number; message: string } {
  const errObj = err as { status?: number; message?: string };
  const status = typeof errObj?.status === 'number' ? errObj.status : 500;
  const rawMessage = errObj?.message || 'An unexpected AI service error occurred.';
  if (status === 403 || rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('PERMISSION_DENIED')) {
    return {
      status,
      message: 'Gemini API authentication failed. Please check the API key configured in Settings > Secrets.',
    };
  }
  if (status === 429 || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return {
      status: 429,
      message: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  return { status, message: rawMessage };
}

interface ItemInput {
  id?: string;
  type: 'lost' | 'found';
  title: string;
  category: string;
  description: string;
  locationName: string;
  locationZone?: string;
  lat?: number;
  lng?: number;
  occurredAt: string;
  imageUrl?: string;
  attributes?: {
    brand?: string;
    primaryColor?: string;
    material?: string;
    distinguishingMarks?: string;
    condition?: string;
  };
  privateClues?: string;
}

const ALLOWED_CATEGORIES = [
  'Electronics',
  'Bags & Luggage',
  'Keys & Cards',
  'Jewelry & Watches',
  'Documents',
  'Clothing & Accessories',
  'Other',
];

async function createAppServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Upload image endpoint (keeps Firestore documents compact and quota-friendly)
  app.post('/api/uploads', (req, res) => {
    try {
      const { dataUrl } = req.body as { dataUrl?: string };
      if (!dataUrl || typeof dataUrl !== 'string') {
        res.status(400).json({ error: 'Missing image dataUrl.' });
        return;
      }
      const parsed = parseDataUrl(dataUrl);
      if (!parsed) {
        res.status(400).json({ error: 'Unsupported image format. Please upload JPG, PNG, or WebP.' });
        return;
      }
      const buffer = Buffer.from(parsed.data, 'base64');
      if (buffer.length > 5 * 1024 * 1024) {
        res.status(413).json({ error: 'Image must be smaller than 5 MB.' });
        return;
      }
      const ext = parsed.mimeType === 'image/png' ? 'png' : parsed.mimeType === 'image/webp' ? 'webp' : 'jpg';
      const filename = `item_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
      fs.writeFileSync(path.join(uploadsDir, filename), buffer);
      res.json({ url: `/api/uploads/${filename}` });
    } catch (err) {
      console.error('Upload error:', err);
      res.status(500).json({ error: 'Failed to store uploaded image.' });
    }
  });

  app.get('/api/uploads/:filename', (req, res) => {
    const filename = req.params.filename;
    if (!/^[a-zA-Z0-9_\-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
      res.status(400).json({ error: 'Invalid filename.' });
      return;
    }
    const target = path.resolve(uploadsDir, filename);
    if (!target.startsWith(uploadsDir + path.sep) || !fs.existsSync(target)) {
      res.status(404).json({ error: 'Image not found.' });
      return;
    }
    res.sendFile(target);
  });

  // 1. Multimodal Vision Intake: Extract attributes & hidden verification clues from photo/notes
  app.post('/api/ai/analyze-item', async (req, res) => {
    try {
      const { imageDataUrl, imageUrl, notes, type } = req.body as {
        imageDataUrl?: string;
        imageUrl?: string;
        notes?: string;
        type?: 'lost' | 'found';
      };

      const imagePart = loadLocalImagePart(imageDataUrl || imageUrl);
      if (!imagePart && (!notes || !notes.trim())) {
        res.status(400).json({ error: 'Provide either a photo or a brief description to analyze.' });
        return;
      }

      const ai = getGenAIClient();
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
      if (imagePart) parts.push(imagePart);
      parts.push({
        text: [
          `Analyze this ${type === 'found' ? 'found' : 'lost'} item for a Lost & Found intake form.`,
          notes ? `Reporter notes: ${notes}` : 'No additional notes provided.',
          `Choose category strictly from: ${ALLOWED_CATEGORIES.join(', ')}.`,
          'Extract concise, factual visual details without hallucinating invisible text.',
          'For suggestedPrivateClues, suggest 2 to 3 specific verification facts (such as pocket contents, scratches, case details, engraving, or lockscreen/accessories) that a reporter can record privately to verify true ownership later.',
        ].join('\n'),
      });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: { parts },
          config: {
            systemInstruction:
              'You are a meticulous Lost & Found intake specialist. Produce objective, factual structured metadata.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING, description: 'Concise 3 to 7 word item title.' },
                category: { type: Type.STRING, description: 'One of the allowed categories.' },
                description: { type: Type.STRING, description: 'Clear 2-sentence objective description.' },
                brand: { type: Type.STRING, description: 'Visible brand or Unknown.' },
                primaryColor: { type: Type.STRING, description: 'Primary color(s).' },
                material: { type: Type.STRING, description: 'Main material(s).' },
                distinguishingMarks: {
                  type: Type.STRING,
                  description: 'Visible scuffs, hardware, stickers, wear, or unique markers.',
                },
                condition: { type: Type.STRING, description: 'Observed condition (e.g., Gently used, Scuffed).' },
                suggestedPrivateClues: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: '2 to 3 verification clues or prompts useful for confirming ownership.',
                },
              },
              required: [
                'title',
                'category',
                'description',
                'brand',
                'primaryColor',
                'material',
                'distinguishingMarks',
                'condition',
                'suggestedPrivateClues',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      if (!ALLOWED_CATEGORIES.includes(parsed.category)) {
        parsed.category = 'Other';
      }
      res.json(parsed);
    } catch (err) {
      console.error('AI analyze-item error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Autonomous Multimodal Matching Engine (Vision + Description + Location + Timestamp)
  app.post('/api/ai/match', async (req, res) => {
    try {
      const { sourceItem, candidates } = req.body as {
        sourceItem?: ItemInput;
        candidates?: ItemInput[];
      };

      if (!sourceItem || !Array.isArray(candidates) || candidates.length === 0) {
        res.status(400).json({ error: 'Source item and at least one candidate item are required.' });
        return;
      }

      const cappedCandidates = candidates.slice(0, 8);
      const ai = getGenAIClient();

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      const sourcePhoto = loadLocalImagePart(sourceItem.imageUrl);
      parts.push({
        text: [
          `SOURCE ITEM (${sourceItem.type.toUpperCase()}):`,
          `ID: ${sourceItem.id || 'source'}`,
          `Title: ${sourceItem.title}`,
          `Category: ${sourceItem.category}`,
          `Description: ${sourceItem.description}`,
          `Location: ${sourceItem.locationName} (${sourceItem.locationZone || 'General'})`,
          `Timestamp: ${sourceItem.occurredAt}`,
          `Attributes: ${JSON.stringify(sourceItem.attributes || {})}`,
          sourcePhoto ? 'The next image is the SOURCE ITEM photo.' : 'No photo provided for the source item.',
        ].join('\n'),
      });
      if (sourcePhoto) parts.push(sourcePhoto);

      const spatialTemporalMap: Record<string, { distanceMeters: number | null; timeDeltaHours: number | null }> = {};

      cappedCandidates.forEach((cand, idx) => {
        const lostItem = sourceItem.type === 'lost' ? sourceItem : cand;
        const foundItem = sourceItem.type === 'found' ? sourceItem : cand;
        const distanceMeters = haversineMeters(lostItem.lat, lostItem.lng, foundItem.lat, foundItem.lng);
        const timeDeltaHours = computeTimeDeltaHours(lostItem.occurredAt, foundItem.occurredAt);
        const candId = cand.id || `cand_${idx}`;
        spatialTemporalMap[candId] = { distanceMeters, timeDeltaHours };

        const candPhoto = loadLocalImagePart(cand.imageUrl);
        parts.push({
          text: [
            `\nCANDIDATE #${idx + 1} (${cand.type.toUpperCase()}):`,
            `candidateId: ${candId}`,
            `Title: ${cand.title}`,
            `Category: ${cand.category}`,
            `Description: ${cand.description}`,
            `Location: ${cand.locationName} (${cand.locationZone || 'General'})`,
            `Timestamp: ${cand.occurredAt}`,
            `Attributes: ${JSON.stringify(cand.attributes || {})}`,
            `Computed distance between lost & found coordinates: ${
              distanceMeters !== null ? `${distanceMeters} meters` : 'Unknown'
            }`,
            `Computed time delta (found minus lost): ${
              timeDeltaHours !== null ? `${timeDeltaHours} hours` : 'Unknown'
            } (positive means found AFTER lost, which is causally plausible; strongly negative is less plausible).`,
            candPhoto
              ? `The next image is CANDIDATE #${idx + 1} (${candId}) photo.`
              : `No photo provided for CANDIDATE #${idx + 1}.`,
          ].join('\n'),
        });
        if (candPhoto) parts.push(candPhoto);
      });

      parts.push({
        text: [
          '\nTASK:',
          'Evaluate every candidate against the SOURCE ITEM across four dimensions (each 0-100):',
          '1. visualScore: visual similarity between images (shape, color, hardware, wear, silhouette). If an image is missing, score based on visual cues in text.',
          '2. descriptionScore: semantic alignment of item type, brand, material, and features.',
          '3. locationScore: geographic proximity and plausible movement between locations.',
          '4. timeScore: temporal plausibility (found shortly after lost scores high; found long before lost scores low).',
          'Compute overallConfidence (0-100) weighted carefully so unrelated categories score < 20 and genuine matching items score >= 65.',
          'For every candidate with overallConfidence >= 45, generate exactly 3 specific, fair ownership verification questions based on details of the FOUND item (without leaking answers or hidden clues in the question text!). For low-confidence non-matches (< 45), return an empty verificationQuestions array.',
          'Return one evaluation object per candidateId.',
        ].join('\n'),
      });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: { parts },
          config: {
            systemInstruction:
              'You are an autonomous Lost & Found matching agent. Be rigorous, calibrated, and honest about discrepancies. Never inflate scores for mismatched categories or unrelated items.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                evaluations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      candidateId: { type: Type.STRING },
                      overallConfidence: { type: Type.INTEGER },
                      visualScore: { type: Type.INTEGER },
                      descriptionScore: { type: Type.INTEGER },
                      locationScore: { type: Type.INTEGER },
                      timeScore: { type: Type.INTEGER },
                      reasoning: { type: Type.STRING },
                      discrepancies: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                      verificationQuestions: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: [
                      'candidateId',
                      'overallConfidence',
                      'visualScore',
                      'descriptionScore',
                      'locationScore',
                      'timeScore',
                      'reasoning',
                      'discrepancies',
                      'verificationQuestions',
                    ],
                  },
                },
              },
              required: ['evaluations'],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{"evaluations":[]}').trim()) as {
        evaluations: Array<{
          candidateId: string;
          overallConfidence: number;
          visualScore: number;
          descriptionScore: number;
          locationScore: number;
          timeScore: number;
          reasoning: string;
          discrepancies: string[];
          verificationQuestions: string[];
        }>;
      };

      const enriched = (parsed.evaluations || [])
        .map((ev) => ({
          ...ev,
          overallConfidence: Math.max(0, Math.min(100, Math.round(ev.overallConfidence))),
          visualScore: Math.max(0, Math.min(100, Math.round(ev.visualScore))),
          descriptionScore: Math.max(0, Math.min(100, Math.round(ev.descriptionScore))),
          locationScore: Math.max(0, Math.min(100, Math.round(ev.locationScore))),
          timeScore: Math.max(0, Math.min(100, Math.round(ev.timeScore))),
          discrepancies: (ev.discrepancies || []).slice(0, 4),
          verificationQuestions: (ev.verificationQuestions || []).slice(0, 4),
          distanceMeters: spatialTemporalMap[ev.candidateId]?.distanceMeters ?? null,
          timeDeltaHours: spatialTemporalMap[ev.candidateId]?.timeDeltaHours ?? null,
        }))
        .sort((a, b) => b.overallConfidence - a.overallConfidence);

      res.json({ evaluations: enriched });
    } catch (err) {
      console.error('AI match error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Ownership Verification Evaluator
  app.post('/api/ai/verify-ownership', async (req, res) => {
    try {
      const { lostItem, foundItem, privateClues, verificationQuestions, claimantAnswers } = req.body as {
        lostItem?: ItemInput;
        foundItem?: ItemInput;
        privateClues?: string;
        verificationQuestions?: string[];
        claimantAnswers?: string[];
      };

      if (
        !lostItem ||
        !foundItem ||
        !Array.isArray(verificationQuestions) ||
        !Array.isArray(claimantAnswers) ||
        verificationQuestions.length === 0
      ) {
        res.status(400).json({ error: 'Match items, verification questions, and answers are required.' });
        return;
      }

      const ai = getGenAIClient();
      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

      const foundPhoto = loadLocalImagePart(foundItem.imageUrl);
      if (foundPhoto) {
        parts.push({ text: 'FOUND ITEM REFERENCE PHOTO:' });
        parts.push(foundPhoto);
      }

      const qaLines = verificationQuestions.map(
        (q, i) => `Q${i + 1}: ${q}\nClaimant Answer ${i + 1}: ${claimantAnswers[i] || '(No answer)'}`
      );

      parts.push({
        text: [
          'Verify whether the claimant is the genuine owner of the found item.',
          `LOST REPORT: ${lostItem.title} | ${lostItem.description} | Lost at ${lostItem.locationName} (${lostItem.occurredAt}) | Attributes: ${JSON.stringify(lostItem.attributes || {})}`,
          `FOUND REPORT: ${foundItem.title} | ${foundItem.description} | Found at ${foundItem.locationName} (${foundItem.occurredAt}) | Attributes: ${JSON.stringify(foundItem.attributes || {})}`,
          privateClues ? `FINDER PRIVATE VERIFICATION NOTES: ${privateClues}` : 'No extra private clues recorded.',
          '\nVERIFICATION Q&A:',
          ...qaLines,
          '\nINSTRUCTIONS:',
          'Evaluate each answer fairly against the found item photo, attributes, and finder private notes.',
          '- Use verdict="verified" if the claimant demonstrates clear, consistent ownership across the answers (confidence >= 75).',
          '- Use verdict="needs_review" if answers are partially plausible or ambiguous and require human finder confirmation (confidence 45-74).',
          '- Use verdict="rejected" if answers clearly contradict the found item or are generic guesses (confidence < 45).',
          'Also recommend a safe, well-lit public handoff location near the found location (e.g., building reception desk, transit security office, campus help desk) and a brief handoff tip.',
        ].join('\n'),
      });

      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: { parts },
          config: {
            systemInstruction:
              'You are an impartial Lost & Found ownership verification adjudicator. Protect against false claims while being fair to genuine owners who recall details in everyday language.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                verdict: { type: Type.STRING, description: 'One of: verified, needs_review, rejected' },
                confidence: { type: Type.INTEGER },
                summary: { type: Type.STRING },
                questionEvaluations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      question: { type: Type.STRING },
                      status: { type: Type.STRING, description: 'pass, partial, or fail' },
                      note: { type: Type.STRING },
                    },
                    required: ['question', 'status', 'note'],
                  },
                },
                recommendedHandoffLocation: { type: Type.STRING },
                recommendedHandoffNote: { type: Type.STRING },
              },
              required: [
                'verdict',
                'confidence',
                'summary',
                'questionEvaluations',
                'recommendedHandoffLocation',
                'recommendedHandoffNote',
              ],
            },
          },
        })
      );

      const parsed = JSON.parse((response.text ?? '{}').trim());
      if (!['verified', 'needs_review', 'rejected'].includes(parsed.verdict)) {
        parsed.verdict = 'needs_review';
      }
      parsed.confidence = Math.max(0, Math.min(100, Math.round(parsed.confidence || 50)));
      res.json(parsed);
    } catch (err) {
      console.error('AI verify-ownership error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 4. Agentic Recovery Coordinator (suggests handoff plan / safe desk / release protocol)
  app.post('/api/ai/recovery-plan', async (req, res) => {
    try {
      const { lostItem, foundItem, status, userPrompt } = req.body as {
        lostItem?: ItemInput;
        foundItem?: ItemInput;
        status?: string;
        userPrompt?: string;
      };

      if (!lostItem || !foundItem) {
        res.status(400).json({ error: 'Both lost and found items are required.' });
        return;
      }

      const ai = getGenAIClient();
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: MODEL_NAME,
          contents: [
            `Item being recovered: ${foundItem.title} (${foundItem.category}).`,
            `Lost near: ${lostItem.locationName}. Found at: ${foundItem.locationName}.`,
            `Current recovery stage: ${status || 'verified'}.`,
            userPrompt
              ? `User request: ${userPrompt}`
              : 'Propose a safe, convenient public handoff plan with two suggested time windows and a concise handoff message to send to the other party.',
          ].join('\n'),
          config: {
            systemInstruction:
              'You are a concise, practical Lost & Found recovery coordinator. Always recommend well-lit public desks, security offices, or manned transit counters—never private residences.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                suggestedLocation: { type: Type.STRING },
                suggestedWindow: { type: Type.STRING },
                draftMessage: { type: Type.STRING },
                safetyChecklist: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['suggestedLocation', 'suggestedWindow', 'draftMessage', 'safetyChecklist'],
            },
          },
        })
      );

      res.json(JSON.parse((response.text ?? '{}').trim()));
    } catch (err) {
      console.error('AI recovery-plan error:', err);
      const formatted = formatApiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (process.env.NODE_ENV === 'production') {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Reclaim server listening on http://0.0.0.0:${PORT}`);
  });
}

createAppServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
