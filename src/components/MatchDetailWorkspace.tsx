import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  KeyRound,
  Loader2,
  MapPin,
  Send,
  ShieldCheck,
  Sparkles,
  XCircle,
} from 'lucide-react';
import {
  FIELD_LIMITS,
  type AIRecoveryPlan,
  type AIVerificationResult,
  type LostFoundItem,
  type MatchRecord,
  type MatchStatus,
  type RecoveryMessage,
} from '../types/lostFound';
import { generateRecoveryPlanWithAI, verifyOwnershipWithAI } from '../lib/api';
import {
  completeMatchRecovery,
  dismissMatchCandidate,
  finderOverrideVerification,
  getPrivateCluesForItem,
  postRecoveryMessage,
  saveVerificationOutcome,
  scheduleMatchHandoff,
  subscribeMatchMessages,
} from '../lib/firestoreService';
import { ItemImage } from './ItemImage';

interface MatchDetailWorkspaceProps {
  user: User;
  match: MatchRecord;
  lostItem?: LostFoundItem;
  foundItem?: LostFoundItem;
  onBack: () => void;
}

const WORKFLOW_STEPS: Array<{ key: string; label: string }> = [
  { key: 'matched', label: 'Matched' },
  { key: 'questions', label: 'Verification' },
  { key: 'verified', label: 'Verified' },
  { key: 'handoff', label: 'Handoff Scheduled' },
  { key: 'recovered', label: 'Recovered' },
];

function getActiveStepIndex(status: MatchStatus): number {
  switch (status) {
    case 'pending_verification':
      return 1;
    case 'needs_review':
      return 1;
    case 'verified':
      return 2;
    case 'handoff_scheduled':
      return 3;
    case 'recovered':
      return 4;
    default:
      return 0;
  }
}

function formatStatusLabel(status: MatchStatus): { text: string; tone: string } {
  switch (status) {
    case 'pending_verification':
      return { text: 'Pending ownership verification', tone: 'text-amber-700' };
    case 'needs_review':
      return { text: 'Awaiting finder review', tone: 'text-amber-700' };
    case 'verified':
      return { text: 'Ownership verified', tone: 'text-emerald-700' };
    case 'handoff_scheduled':
      return { text: 'Handoff scheduled', tone: 'text-blue-700' };
    case 'recovered':
      return { text: 'Recovered and closed', tone: 'text-emerald-700' };
    case 'dismissed':
      return { text: 'Dismissed', tone: 'text-slate-500' };
  }
}

function formatDistance(meters: number): string {
  if (meters < 0) return 'Distance unavailable';
  if (meters < 1000) return `${meters} m apart`;
  return `${(meters / 1000).toFixed(2)} km apart`;
}

function formatTimeDelta(hours: number): string {
  if (hours === 0) return 'Reported at same hour';
  if (hours > 0) return `Found ${hours}h after loss`;
  return `Found ${Math.abs(hours)}h before reported loss`;
}

export function MatchDetailWorkspace({
  user,
  match,
  lostItem,
  foundItem,
  onBack,
}: MatchDetailWorkspaceProps) {
  const [answers, setAnswers] = useState<string[]>(() =>
    match.verificationQuestions.map((_, idx) => match.claimantAnswers[idx] || '')
  );
  const [verificationDetails, setVerificationDetails] = useState<AIVerificationResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  const [handoffLocation, setHandoffLocation] = useState(
    match.handoffLocation || foundItem?.locationName || ''
  );
  const [handoffTime, setHandoffTime] = useState(match.handoffTime || 'Tomorrow · 12:30 PM – 1:15 PM');
  const [scheduling, setScheduling] = useState(false);

  const [recoveryPlan, setRecoveryPlan] = useState<AIRecoveryPlan | null>(null);
  const [planning, setPlanning] = useState(false);

  const [messages, setMessages] = useState<RecoveryMessage[]>([]);
  const [messageInput, setMessageInput] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);

  const [releaseCodeInput, setReleaseCodeInput] = useState('');
  const [completing, setCompleting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [actionSuccess, setActionSuccess] = useState('');

  useEffect(() => {
    setAnswers(match.verificationQuestions.map((_, idx) => match.claimantAnswers[idx] || ''));
    if (match.handoffLocation) setHandoffLocation(match.handoffLocation);
    if (match.handoffTime) setHandoffTime(match.handoffTime);
  }, [match.id, match.handoffLocation, match.handoffTime]);

  useEffect(() => {
    const unsubscribe = subscribeMatchMessages(match.id, setMessages);
    return unsubscribe;
  }, [match.id]);

  const isLostOwner = match.lostOwnerId === user.uid;
  const isFoundOwner = match.foundOwnerId === user.uid;
  const activeStep = getActiveStepIndex(match.status);
  const statusInfo = formatStatusLabel(match.status);

  const handleSubmitVerification = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionSuccess('');

    if (!lostItem || !foundItem) {
      setActionError('Both linked item records must be loaded to run verification.');
      return;
    }
    if (answers.some((a) => !a.trim())) {
      setActionError('Please answer every verification question before submitting.');
      return;
    }

    setVerifying(true);
    try {
      const privateClues = await getPrivateCluesForItem(foundItem.id);
      const result = await verifyOwnershipWithAI({
        lostItem,
        foundItem,
        privateClues,
        verificationQuestions: match.verificationQuestions,
        claimantAnswers: answers.map((a) => a.trim()),
      });

      setVerificationDetails(result);
      await saveVerificationOutcome(user, match, {
        claimantAnswers: answers.map((a) => a.trim()),
        verdict: result.verdict,
        confidence: result.confidence,
        summary: result.summary,
        recommendedHandoffLocation: result.recommendedHandoffLocation || foundItem.locationName,
      });

      if (result.recommendedHandoffLocation) {
        setHandoffLocation(result.recommendedHandoffLocation);
      }

      setActionSuccess(
        result.verdict === 'verified'
          ? 'Ownership verified. A unique handoff release code has been generated.'
          : result.verdict === 'needs_review'
            ? 'Answers recorded and forwarded for finder review.'
            : 'Verification did not reach confidence threshold. You may refine your answers.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Ownership verification failed.');
    } finally {
      setVerifying(false);
    }
  };

  const handleFinderDecision = async (approve: boolean) => {
    setActionError('');
    setActionSuccess('');
    setVerifying(true);
    try {
      await finderOverrideVerification(
        user,
        match,
        approve,
        approve
          ? 'Finder confirmed claimant details match the found item.'
          : 'Finder indicated the submitted details did not match the item.',
        handoffLocation || foundItem?.locationName || 'Main Security Reception Desk'
      );
      setActionSuccess(
        approve
          ? 'Claim approved. You can now coordinate the public handoff.'
          : 'Match dismissed cleanly.'
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update review status.');
    } finally {
      setVerifying(false);
    }
  };

  const handleGenerateRecoveryPlan = async () => {
    if (!lostItem || !foundItem) return;
    setActionError('');
    setPlanning(true);
    try {
      const plan = await generateRecoveryPlanWithAI({
        lostItem,
        foundItem,
        status: match.status,
      });
      setRecoveryPlan(plan);
      if (plan.suggestedLocation) setHandoffLocation(plan.suggestedLocation);
      if (plan.suggestedWindow) setHandoffTime(plan.suggestedWindow);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not generate handoff plan.');
    } finally {
      setPlanning(false);
    }
  };

  const handleScheduleHandoff = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionSuccess('');
    if (!handoffLocation.trim() || !handoffTime.trim()) {
      setActionError('Enter both a public pickup location and a time window.');
      return;
    }
    setScheduling(true);
    try {
      await scheduleMatchHandoff(user, match, handoffLocation.trim(), handoffTime.trim());
      await postRecoveryMessage(
        user,
        match.id,
        'agent',
        `Handoff scheduled at ${handoffLocation.trim()} (${handoffTime.trim()}). Confirm release code ${match.handoffCode || 'on file'} in person to close recovery.`
      );
      setActionSuccess('Handoff scheduled and participants notified.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to schedule handoff.');
    } finally {
      setScheduling(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageInput.trim()) return;
    setActionError('');
    setSendingMsg(true);
    try {
      await postRecoveryMessage(
        user,
        match.id,
        isFoundOwner && !isLostOwner ? 'finder' : 'owner',
        messageInput.trim()
      );
      setMessageInput('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSendingMsg(false);
    }
  };

  const handleConfirmRecovery = async (e: React.FormEvent) => {
    e.preventDefault();
    setActionError('');
    setActionSuccess('');
    if (
      match.handoffCode &&
      releaseCodeInput.trim().toUpperCase() !== match.handoffCode.trim().toUpperCase()
    ) {
      setActionError(`Release code does not match ${match.handoffCode}. Confirm the code at handoff.`);
      return;
    }
    setCompleting(true);
    try {
      await completeMatchRecovery(user, match);
      setActionSuccess('Item marked as recovered and case closed.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not finalize recovery.');
    } finally {
      setCompleting(false);
    }
  };

  const handleDismiss = async () => {
    setActionError('');
    try {
      await dismissMatchCandidate(match.id);
      setActionSuccess('Match candidate dismissed.');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to dismiss match.');
    }
  };

  return (
    <div className="space-y-8">
      {/* Header & Back Control */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-5 border-b border-slate-200">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 transition-colors mb-1"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Matches
          </button>
          <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
            {match.lostItemTitle}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <span className={`font-semibold ${statusInfo.tone}`}>{statusInfo.text}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700">
              {match.overallConfidence}% match confidence
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{formatDistance(match.distanceMeters)}</span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums">{formatTimeDelta(match.timeDeltaHours)}</span>
          </div>
        </div>

        {match.status !== 'recovered' && match.status !== 'dismissed' && (
          <button
            type="button"
            onClick={handleDismiss}
            className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-red-700 border border-slate-200 hover:border-red-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Not a Match
          </button>
        )}
      </div>

      {/* Horizontal Agentic Progress Rail */}
      {match.status !== 'dismissed' && (
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {WORKFLOW_STEPS.map((step, idx) => {
            const done = idx < activeStep || match.status === 'recovered';
            const current = idx === activeStep && match.status !== 'recovered';
            return (
              <div
                key={step.key}
                className={`pt-2.5 border-t-2 transition-colors ${
                  done
                    ? 'border-emerald-600'
                    : current
                      ? 'border-blue-600'
                      : 'border-slate-200'
                }`}
              >
                <div className="text-[11px] font-mono tabular-nums text-slate-400">
                  0{idx + 1}
                </div>
                <div
                  className={`text-xs font-medium mt-0.5 ${
                    done
                      ? 'text-emerald-800'
                      : current
                        ? 'text-blue-700'
                        : 'text-slate-500'
                  }`}
                >
                  {step.label}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {actionError && (
        <div className="p-3.5 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg">
          {actionError}
        </div>
      )}
      {actionSuccess && (
        <div className="p-3.5 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
          {actionSuccess}
        </div>
      )}

      {/* Side-by-Side Visual & Spatial-Temporal Evidence */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
          {/* Lost Report */}
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold text-red-700">Lost Report</span>
              <span className="font-mono tabular-nums">
                {lostItem ? new Date(lostItem.occurredAt).toLocaleString() : '—'}
              </span>
            </div>
            <ItemImage
              src={match.lostImageUrl}
              alt={match.lostItemTitle}
              fallbackLabel={match.lostItemTitle}
              className="w-full aspect-[4/3] rounded-lg border border-slate-200"
            />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                {match.lostItemTitle}
              </h2>
              {lostItem && (
                <>
                  <p className="text-xs text-slate-500 mt-1">
                    {lostItem.locationName} · {lostItem.category}
                  </p>
                  <p className="text-sm text-slate-700 mt-2.5 leading-relaxed">
                    {lostItem.description}
                  </p>
                  <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-slate-400">Color:</span>{' '}
                      <span className="text-slate-800 font-medium">{lostItem.primaryColor}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Material:</span>{' '}
                      <span className="text-slate-800 font-medium">{lostItem.material}</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Found Report */}
          <div className="p-6 space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span className="font-semibold text-emerald-700">Found Report</span>
              <span className="font-mono tabular-nums">
                {foundItem ? new Date(foundItem.occurredAt).toLocaleString() : '—'}
              </span>
            </div>
            <ItemImage
              src={match.foundImageUrl}
              alt={match.foundItemTitle}
              fallbackLabel={match.foundItemTitle}
              className="w-full aspect-[4/3] rounded-lg border border-slate-200"
            />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-900">
                {match.foundItemTitle}
              </h2>
              {foundItem && (
                <>
                  <p className="text-xs text-slate-500 mt-1">
                    {foundItem.locationName} · {foundItem.category}
                  </p>
                  <p className="text-sm text-slate-700 mt-2.5 leading-relaxed">
                    {foundItem.description}
                  </p>
                  <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-slate-400">Color:</span>{' '}
                      <span className="text-slate-800 font-medium">{foundItem.primaryColor}</span>
                    </div>
                    <div>
                      <span className="text-slate-400">Condition:</span>{' '}
                      <span className="text-slate-800 font-medium">{foundItem.condition}</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>

        {/* 4-Factor Signal Breakdown + Reasoning */}
        <div className="p-6 bg-slate-50/70 border-t border-slate-200 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            {[
              { label: 'Visual Match', score: match.visualScore },
              { label: 'Description', score: match.descriptionScore },
              { label: 'Location Proximity', score: match.locationScore },
              { label: 'Time Alignment', score: match.timeScore },
            ].map((metric) => (
              <div key={metric.label} className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <span className="text-slate-600">{metric.label}</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {metric.score}%
                  </span>
                </div>
                <div className="h-1.5 bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      metric.score >= 75
                        ? 'bg-emerald-600'
                        : metric.score >= 50
                          ? 'bg-blue-600'
                          : 'bg-amber-600'
                    }`}
                    style={{ width: `${metric.score}%` }}
                  />
                </div>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-200/80 text-sm text-slate-700 leading-relaxed">
            <span className="font-semibold text-slate-900">Match rationale: </span>
            {match.reasoning}
          </div>

          {match.discrepancies.length > 0 && (
            <div className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Points to confirm: </span>
              {match.discrepancies.join(' · ')}
            </div>
          )}
        </div>
      </div>

      {/* Stage 1: Ownership Verification Questionnaire */}
      {(match.status === 'pending_verification' || match.status === 'needs_review') && (
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Ownership Verification
              </h2>
              <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                Answer these questions generated from the found item&apos;s intake details and private finder clues. Gemini evaluates your answers before releasing handoff details.
              </p>
            </div>
            {match.verificationVerdict !== 'pending' && (
              <div className="text-xs font-mono tabular-nums text-slate-600">
                Last verdict: <strong className="text-slate-900">{match.verificationVerdict}</strong> (
                {match.verificationConfidence}%)
              </div>
            )}
          </div>

          {match.verificationSummary && (
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700 space-y-2">
              <div className="font-semibold text-slate-900">AI Verification Assessment</div>
              <p className="leading-relaxed">{match.verificationSummary}</p>
              {verificationDetails?.questionEvaluations && (
                <div className="pt-2 border-t border-slate-200 space-y-1.5">
                  {verificationDetails.questionEvaluations.map((ev, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <span
                        className={`font-semibold shrink-0 ${
                          ev.status === 'pass'
                            ? 'text-emerald-700'
                            : ev.status === 'partial'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {ev.status === 'pass' ? 'Pass' : ev.status === 'partial' ? 'Partial' : 'Miss'}
                      </span>
                      <span className="text-slate-600">{ev.note}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {isLostOwner && (
            <form onSubmit={handleSubmitVerification} className="space-y-4">
              {match.verificationQuestions.map((question, idx) => (
                <div key={idx} className="space-y-1.5">
                  <label
                    htmlFor={`vq-${idx}`}
                    className="block text-sm font-medium text-slate-900"
                  >
                    {idx + 1}. {question}
                  </label>
                  <input
                    id={`vq-${idx}`}
                    type="text"
                    required
                    maxLength={480}
                    value={answers[idx] || ''}
                    onChange={(e) => {
                      const next = [...answers];
                      next[idx] = e.target.value;
                      setAnswers(next);
                    }}
                    placeholder="Provide specific details only the owner would know..."
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              ))}

              <div className="pt-2 flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={verifying}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  {verifying ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4" />
                  )}
                  {verifying ? 'Evaluating ownership...' : 'Verify Ownership with AI'}
                </button>
              </div>
            </form>
          )}

          {isFoundOwner && match.status === 'needs_review' && (
            <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <p className="text-xs text-slate-600">
                As the finder, you can approve this claim manually or decline if details do not match.
              </p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => handleFinderDecision(false)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <XCircle className="w-3.5 h-3.5" />
                  Decline Claim
                </button>
                <button
                  type="button"
                  disabled={verifying}
                  onClick={() => handleFinderDecision(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Approve Ownership
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Stage 2: Verified Handoff Coordination & Recovery Agent */}
      {(match.status === 'verified' ||
        match.status === 'handoff_scheduled' ||
        match.status === 'recovered') && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Safe Handoff Plan & Release Code */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Safe Recovery &amp; Handoff
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  Coordinate pickup at a manned public desk and confirm the release code in person.
                </p>
              </div>
              {match.handoffCode && (
                <div className="text-right">
                  <div className="text-[11px] text-slate-500">Release Code</div>
                  <div className="font-mono text-lg font-semibold tabular-nums text-slate-900 tracking-wider">
                    {match.handoffCode}
                  </div>
                </div>
              )}
            </div>

            {match.verificationSummary && (
              <div className="text-xs text-slate-600 leading-relaxed">
                <span className="font-semibold text-emerald-700">Verified: </span>
                {match.verificationSummary}
              </div>
            )}

            {match.status !== 'recovered' && (
              <>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-slate-800">
                    Pickup desk &amp; time window
                  </span>
                  <button
                    type="button"
                    onClick={handleGenerateRecoveryPlan}
                    disabled={planning}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                  >
                    {planning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {planning ? 'Planning handoff...' : 'Suggest safe pickup plan'}
                  </button>
                </div>

                {recoveryPlan && (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5 text-xs">
                    <div className="font-semibold text-slate-900">AI Coordinator Suggestion</div>
                    <p className="text-slate-700 leading-relaxed">{recoveryPlan.draftMessage}</p>
                    {recoveryPlan.safetyChecklist.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-slate-600">
                        {recoveryPlan.safetyChecklist.map((tip, i) => (
                          <li key={i}>{tip}</li>
                        ))}
                      </ul>
                    )}
                    <button
                      type="button"
                      onClick={() => setMessageInput(recoveryPlan.draftMessage)}
                      className="text-blue-700 hover:underline font-medium"
                    >
                      Copy draft into message composer
                    </button>
                  </div>
                )}

                <form onSubmit={handleScheduleHandoff} className="space-y-4">
                  <div>
                    <label htmlFor="handoff-loc" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Public handoff location
                    </label>
                    <div className="relative">
                      <MapPin className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        id="handoff-loc"
                        type="text"
                        required
                        maxLength={FIELD_LIMITS.handoffLocation}
                        value={handoffLocation}
                        onChange={(e) => setHandoffLocation(e.target.value)}
                        placeholder="e.g., North Library Main Circulation Desk"
                        className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label htmlFor="handoff-time" className="block text-xs font-medium text-slate-700 mb-1.5">
                      Proposed time window
                    </label>
                    <div className="relative">
                      <CalendarClock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                      <input
                        id="handoff-time"
                        type="text"
                        required
                        maxLength={FIELD_LIMITS.handoffTime}
                        value={handoffTime}
                        onChange={(e) => setHandoffTime(e.target.value)}
                        placeholder="e.g., Tomorrow · 12:30 PM – 1:15 PM"
                        className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={scheduling}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                  >
                    {scheduling && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {match.status === 'handoff_scheduled' ? 'Update Handoff Schedule' : 'Confirm Handoff Schedule'}
                  </button>
                </form>

                {/* Complete Recovery via Release Code */}
                <form
                  onSubmit={handleConfirmRecovery}
                  className="pt-5 border-t border-slate-200 space-y-3"
                >
                  <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                    <KeyRound className="w-4 h-4 text-emerald-700" />
                    Confirm In-Person Handoff &amp; Close Case
                  </div>
                  <p className="text-xs text-slate-500">
                    Enter release code <span className="font-mono font-semibold text-slate-800">{match.handoffCode}</span> once the item is safely returned to close this case.
                  </p>
                  <div className="flex flex-wrap items-center gap-3">
                    <input
                      type="text"
                      required
                      maxLength={24}
                      value={releaseCodeInput}
                      onChange={(e) => setReleaseCodeInput(e.target.value.toUpperCase())}
                      placeholder={match.handoffCode || 'REC-XXXX'}
                      className="w-44 px-3 py-2 text-sm font-mono uppercase tracking-wider bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                    />
                    <button
                      type="submit"
                      disabled={completing}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {completing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      )}
                      Confirm Item Recovered
                    </button>
                  </div>
                </form>
              </>
            )}

            {match.status === 'recovered' && (
              <div className="p-4 bg-emerald-50 border border-emerald-200 rounded-lg space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-900">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700" />
                  Recovery completed
                </div>
                <p className="text-xs text-emerald-800 leading-relaxed">
                  Item was returned at {match.handoffLocation || 'confirmed pickup desk'} and release code{' '}
                  <span className="font-mono font-semibold">{match.handoffCode}</span> was verified.
                </p>
              </div>
            )}
          </div>

          {/* Right: Live Coordination Thread */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl flex flex-col overflow-hidden min-h-[420px]">
            <div className="px-5 py-4 border-b border-slate-200">
              <h3 className="font-display text-sm font-semibold text-slate-900">
                Recovery Coordination Log
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Private messages between verified owner, finder, and coordinator.
              </p>
            </div>

            <div className="flex-1 p-5 space-y-4 overflow-y-auto max-h-[380px]">
              {messages.length === 0 ? (
                <p className="text-xs text-slate-500 leading-relaxed">
                  No messages yet. Use the coordinator suggestion or send a pickup note to align on arrival time.
                </p>
              ) : (
                messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`space-y-1 pb-3 border-b border-slate-100 last:border-b-0 ${
                      msg.role === 'agent' ? 'text-slate-700' : 'text-slate-900'
                    }`}
                  >
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span className="font-semibold text-slate-800">
                        {msg.senderName} ·{' '}
                        <span className="font-normal text-slate-500 capitalize">{msg.role}</span>
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-slate-700">{msg.body}</p>
                  </div>
                ))
              )}
            </div>

            {match.status !== 'recovered' && (
              <form
                onSubmit={handleSendMessage}
                className="p-4 border-t border-slate-200 flex items-center gap-2 bg-slate-50/70"
              >
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.messageBody}
                  value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  placeholder="Write a coordination note..."
                  className="flex-1 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={sendingMsg || !messageInput.trim()}
                  aria-label="Send coordination message"
                  className="inline-flex items-center justify-center p-2 text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-50"
                >
                  {sendingMsg ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
