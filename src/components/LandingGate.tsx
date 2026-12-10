import { useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase';
import { ItemImage } from './ItemImage';

export function LandingGate() {
  const [signingIn, setSigningIn] = useState(false);
  const [error, setError] = useState('');

  const handleSignIn = async () => {
    setError('');
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in was cancelled or failed.');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Reclaim
          </a>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#workflow" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#matching" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Matching Engine
            </a>
            <a href="#verification" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Ownership Proof
            </a>
            <a href="#handoff" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Safe Recovery
            </a>
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={handleSignIn}
              disabled={signingIn}
              className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Balanced 2-Column Hero Split */}
        <section className="max-w-7xl mx-auto px-6 py-16 lg:py-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center">
              <p className="text-xs font-medium text-blue-700 mb-3">
                Autonomous Lost &amp; Found Recovery
              </p>
              <h1
                className="font-display font-semibold text-slate-900 tracking-tight leading-[1.1]"
                style={{ fontSize: 'clamp(2.25rem, 4vw, 3.35rem)', textWrap: 'balance' }}
              >
                Reunite lost belongings through visual matching and verified handoffs
              </h1>
              <p className="mt-5 text-base text-slate-600 leading-relaxed max-w-xl">
                Report a lost or found item with a photograph, location, and timestamp. Reclaim compares visual markers, spatial proximity, and timelines autonomously, generates blind ownership questions, and coordinates safe pickup at a public desk.
              </p>

              {error && (
                <p className="mt-4 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5 max-w-md">
                  {error}
                </p>
              )}

              <div className="mt-8 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={signingIn}
                  className="inline-flex items-center gap-2 px-5 py-3 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  {signingIn ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <>
                      Open Recovery Workspace
                      <ArrowRight className="w-4 h-4" />
                    </>
                  )}
                </button>
                <span className="text-xs text-slate-500">
                  Google account required to keep claims and pickup codes private.
                </span>
              </div>
            </div>

            {/* Right Visual Showcase (Real Generated Photography) */}
            <div className="lg:col-span-6 grid grid-cols-2 gap-4 items-stretch">
              <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-white col-span-2 aspect-[16/9] lg:aspect-auto lg:min-h-[220px]">
                <ItemImage
                  src="/src/assets/images/item_backpack_lost_1796885396048.jpg"
                  alt="Charcoal waxed canvas commuter backpack at North Library"
                  className="w-full h-full"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-4 text-white">
                  <div className="text-xs font-medium">Charcoal Waxed Canvas Backpack</div>
                  <div className="text-[11px] text-slate-200 mt-0.5">
                    North Library · Visual, location &amp; timeline matched
                  </div>
                </div>
              </div>

              <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-white aspect-[4/3]">
                <ItemImage
                  src="/src/assets/images/item_headphones_found_1796885393648.jpg"
                  alt="Matte silver wireless headphones logged at Central Transit desk"
                  className="w-full h-full"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-3 text-white">
                  <div className="text-xs font-medium">Silver Wireless Headphones</div>
                  <div className="text-[11px] text-slate-200">Central Transit · Intake logged</div>
                </div>
              </div>

              <div className="relative rounded-xl overflow-hidden border border-slate-200 bg-white aspect-[4/3]">
                <ItemImage
                  src="/src/assets/images/item_watch_lost_1796885351906.jpg"
                  alt="Brushed steel automatic wristwatch with navy blue dial"
                  className="w-full h-full"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/80 via-slate-950/35 to-transparent p-3 text-white">
                  <div className="text-xs font-medium">Brushed Steel Watch</div>
                  <div className="text-[11px] text-slate-200">Civic Plaza · Verification active</div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Mechanism-to-Outcome Strip */}
        <section id="workflow" className="border-t border-slate-200 bg-white">
          <div className="max-w-7xl mx-auto px-6 py-16 grid grid-cols-1 md:grid-cols-3 gap-10">
            <div id="matching" className="space-y-2.5">
              <div className="font-mono text-xs text-slate-400">01</div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Multimodal Autonomous Matching
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Every new report is analyzed visually and cross-checked against open opposite-type listings across image similarity, description semantics, geographic distance, and causal timestamps.
              </p>
            </div>

            <div id="verification" className="space-y-2.5">
              <div className="font-mono text-xs text-slate-400">02</div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Blind Ownership Verification
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Hidden finder clues remain isolated from public view. When a match surfaces, the agent drafts three targeted ownership questions and evaluates claimant answers before revealing handoff details.
              </p>
            </div>

            <div id="handoff" className="space-y-2.5">
              <div className="font-mono text-xs text-slate-400">03</div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Coordinated Public Recovery
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Verified owners and finders receive instant alerts, a suggested manned public desk, a private coordination log, and a single-use release code to close the return cleanly.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-slate-50">
        <div className="max-w-7xl mx-auto px-6 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>Reclaim · AI Lost &amp; Found Recovery</span>
          <span>Multimodal matching · Blind ownership proof · Public desk handoffs</span>
        </div>
      </footer>
    </div>
  );
}
