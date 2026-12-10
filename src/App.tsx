import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bell,
  CheckCheck,
  Database,
  GitCompareArrows,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  PackageSearch,
  Plus,
  ScanSearch,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  ITEM_CATEGORIES,
  type ItemCategory,
  type ItemType,
  type LostFoundItem,
  type MatchRecord,
  type UserNotification,
  type UserProfile,
} from './types/lostFound';
import { auth, signOutUser } from './lib/firebase';
import { runAIMatching } from './lib/api';
import {
  createLostFoundItem,
  createMatchWithNotifications,
  deleteItemReport,
  ensureUserProfile,
  markNotificationRead,
  seedSampleCases,
  subscribePublicItems,
  subscribeUserMatches,
  subscribeUserNotifications,
} from './lib/firestoreService';
import { LandingGate } from './components/LandingGate';
import { ItemImage } from './components/ItemImage';
import { ReportItemModal } from './components/ReportItemModal';
import { MatchDetailWorkspace } from './components/MatchDetailWorkspace';

type WorkspaceView = 'overview' | 'catalog' | 'matches' | 'notifications';

function formatRelativeTime(isoString: string): string {
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return 'Recently';
  const diffHrs = Math.round((Date.now() - ts) / (1000 * 60 * 60));
  if (diffHrs < 1) return 'Within the hour';
  if (diffHrs < 24) return `${diffHrs}h ago`;
  const days = Math.floor(diffHrs / 24);
  return `${days}d ago`;
}

function matchStatusMeta(status: MatchRecord['status']): { label: string; color: string } {
  switch (status) {
    case 'pending_verification':
      return { label: 'Pending verification', color: 'text-amber-700' };
    case 'needs_review':
      return { label: 'Finder review', color: 'text-amber-700' };
    case 'verified':
      return { label: 'Verified', color: 'text-emerald-700' };
    case 'handoff_scheduled':
      return { label: 'Handoff scheduled', color: 'text-blue-700' };
    case 'recovered':
      return { label: 'Recovered', color: 'text-emerald-700' };
    case 'dismissed':
      return { label: 'Dismissed', color: 'text-slate-500' };
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);

  const [items, setItems] = useState<LostFoundItem[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);
  const [notifications, setNotifications] = useState<UserNotification[]>([]);
  const [loadingData, setLoadingData] = useState(true);

  const [activeView, setActiveView] = useState<WorkspaceView>('overview');
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportDefaultType, setReportDefaultType] = useState<ItemType>('lost');

  // Catalog filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | ItemType>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | ItemCategory>('all');

  // Match queue filters
  const [matchFilter, setMatchFilter] = useState<'active' | 'pending' | 'verified' | 'recovered' | 'dismissed'>('active');

  // Agentic workflow state
  const [scanningItemId, setScanningItemId] = useState<string | null>(null);
  const [fullScanRunning, setFullScanRunning] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [bannerMessage, setBannerMessage] = useState<{ tone: 'info' | 'success' | 'error'; text: string; matchId?: string } | null>(null);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser) {
        try {
          const userProf = await ensureUserProfile(nextUser);
          setProfile(userProf);
        } catch (err) {
          console.error('Failed to sync user profile:', err);
        }
      } else {
        setProfile(null);
        setItems([]);
        setMatches([]);
        setNotifications([]);
        setSelectedMatchId(null);
      }
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid;

  useEffect(() => {
    if (!authReady || !uid) {
      setLoadingData(false);
      return;
    }
    setLoadingData(true);
    let itemsLoaded = false;
    let matchesLoaded = false;

    const checkReady = () => {
      if (itemsLoaded && matchesLoaded) {
        setLoadingData(false);
      }
    };

    const unsubItems = subscribePublicItems((nextItems) => {
      setItems(nextItems);
      itemsLoaded = true;
      checkReady();
    });

    const unsubMatches = subscribeUserMatches(uid, (nextMatches) => {
      setMatches(nextMatches);
      matchesLoaded = true;
      checkReady();
    });

    const unsubNotifs = subscribeUserNotifications(uid, setNotifications);

    return () => {
      unsubItems();
      unsubMatches();
      unsubNotifs();
    };
  }, [authReady, uid]);

  const itemMap = useMemo(() => {
    const map = new Map<string, LostFoundItem>();
    for (const item of items) map.set(item.id, item);
    return map;
  }, [items]);

  const existingMatchPairKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of matches) {
      if (m.status !== 'dismissed') {
        set.add(`${m.lostItemId}::${m.foundItemId}`);
      }
    }
    return set;
  }, [matches]);

  const unreadCount = useMemo(
    () => notifications.filter((n) => !n.read).length,
    [notifications]
  );

  const selectedMatch = useMemo(
    () => (selectedMatchId ? matches.find((m) => m.id === selectedMatchId) || null : null),
    [matches, selectedMatchId]
  );

  const stats = useMemo(() => {
    const openReports = items.filter((i) => i.status === 'open' || i.status === 'matched').length;
    const activeMatches = matches.filter(
      (m) => m.status === 'pending_verification' || m.status === 'needs_review'
    ).length;
    const verifiedHandoffs = matches.filter(
      (m) => m.status === 'verified' || m.status === 'handoff_scheduled'
    ).length;
    const recoveredCount = matches.filter((m) => m.status === 'recovered').length;
    return { openReports, activeMatches, verifiedHandoffs, recoveredCount };
  }, [items, matches]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (typeFilter !== 'all' && item.type !== typeFilter) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.locationName.toLowerCase().includes(q) ||
        item.primaryColor.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, typeFilter, categoryFilter]);

  const filteredMatches = useMemo(() => {
    return matches.filter((m) => {
      if (matchFilter === 'active') return m.status !== 'recovered' && m.status !== 'dismissed';
      if (matchFilter === 'pending') return m.status === 'pending_verification' || m.status === 'needs_review';
      if (matchFilter === 'verified') return m.status === 'verified' || m.status === 'handoff_scheduled';
      if (matchFilter === 'recovered') return m.status === 'recovered';
      return m.status === 'dismissed';
    });
  }, [matches, matchFilter]);

  const runAutonomousScanForItem = async (
    sourceItem: LostFoundItem,
    poolOverride?: LostFoundItem[]
  ): Promise<MatchRecord[]> => {
    if (!user) return [];
    const pool = poolOverride || items;
    const oppositeType: ItemType = sourceItem.type === 'lost' ? 'found' : 'lost';
    const candidates = pool.filter((cand) => {
      if (cand.type !== oppositeType) return false;
      if (cand.status === 'recovered' || cand.status === 'archived') return false;
      const lostId = sourceItem.type === 'lost' ? sourceItem.id : cand.id;
      const foundId = sourceItem.type === 'found' ? sourceItem.id : cand.id;
      return !existingMatchPairKeys.has(`${lostId}::${foundId}`);
    });

    if (candidates.length === 0) {
      return [];
    }

    const evaluations = await runAIMatching(sourceItem, candidates);
    const strongMatches = evaluations.filter((ev) => ev.overallConfidence >= 55);
    const createdMatches: MatchRecord[] = [];

    for (const ev of strongMatches) {
      const candidate = candidates.find((c) => c.id === ev.candidateId);
      if (!candidate) continue;
      const lostItem = sourceItem.type === 'lost' ? sourceItem : candidate;
      const foundItem = sourceItem.type === 'found' ? sourceItem : candidate;
      const pairKey = `${lostItem.id}::${foundItem.id}`;
      if (existingMatchPairKeys.has(pairKey)) continue;

      const created = await createMatchWithNotifications(user, lostItem, foundItem, ev);
      createdMatches.push(created);
    }

    return createdMatches;
  };

  const handleScanSingleItem = async (item: LostFoundItem) => {
    setBannerMessage(null);
    setScanningItemId(item.id);
    try {
      const created = await runAutonomousScanForItem(item);
      if (created.length > 0) {
        setBannerMessage({
          tone: 'success',
          text: `Autonomous scan identified ${created.length} high-confidence ${created.length === 1 ? 'match' : 'matches'} for "${item.title}" and generated verification questions.`,
          matchId: created[0].id,
        });
      } else {
        setBannerMessage({
          tone: 'info',
          text: `No new matches above 55% confidence found for "${item.title}".`,
        });
      }
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Autonomous match scan failed.',
      });
    } finally {
      setScanningItemId(null);
    }
  };

  const handleRunFullWorkspaceScan = async (poolOverride?: LostFoundItem[]) => {
    if (!user) return;
    setBannerMessage(null);
    setFullScanRunning(true);
    try {
      const pool = poolOverride || items;
      const lostItems = pool.filter(
        (i) => i.type === 'lost' && (i.status === 'open' || i.status === 'matched')
      );
      const foundItems = pool.filter(
        (i) => i.type === 'found' && (i.status === 'open' || i.status === 'matched')
      );

      if (lostItems.length === 0 || foundItems.length === 0) {
        setBannerMessage({
          tone: 'info',
          text: 'Need at least one open Lost report and one open Found report to run autonomous matching.',
        });
        return;
      }

      const createdAll: MatchRecord[] = [];
      const seenPairs = new Set(existingMatchPairKeys);

      for (const lostItem of lostItems.slice(0, 5)) {
        const candidates = foundItems.filter(
          (f) => !seenPairs.has(`${lostItem.id}::${f.id}`)
        );
        if (candidates.length === 0) continue;

        const evaluations = await runAIMatching(lostItem, candidates);
        const strong = evaluations.filter((ev) => ev.overallConfidence >= 55);
        for (const ev of strong) {
          const foundItem = candidates.find((c) => c.id === ev.candidateId);
          if (!foundItem) continue;
          const pairKey = `${lostItem.id}::${foundItem.id}`;
          if (seenPairs.has(pairKey)) continue;
          seenPairs.add(pairKey);
          const created = await createMatchWithNotifications(user, lostItem, foundItem, ev);
          createdAll.push(created);
        }
      }

      if (createdAll.length > 0) {
        setBannerMessage({
          tone: 'success',
          text: `Autonomous scan discovered ${createdAll.length} verified candidate ${createdAll.length === 1 ? 'pair' : 'pairs'} across photos, locations, and timestamps.`,
          matchId: createdAll[0].id,
        });
      } else {
        setBannerMessage({
          tone: 'info',
          text: 'Scan complete. All open Lost & Found pairs have already been evaluated.',
        });
      }
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Workspace match scan failed.',
      });
    } finally {
      setFullScanRunning(false);
    }
  };

  const handleLoadSampleCases = async () => {
    if (!user) return;
    setBannerMessage(null);
    setSeedingDemo(true);
    try {
      const seededItems = await seedSampleCases(user);
      setProfile((prev) => (prev ? { ...prev, seededDemo: true } : prev));
      setBannerMessage({
        tone: 'info',
        text: 'Loaded 6 realistic Lost & Found cases. Running autonomous visual and spatial matching now...',
      });
      setSeedingDemo(false);
      await handleRunFullWorkspaceScan([...seededItems, ...items]);
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Failed to load sample cases.',
      });
      setSeedingDemo(false);
    }
  };

  const handleCreateReport = async (
    input: Parameters<typeof createLostFoundItem>[1],
    autoScan: boolean
  ) => {
    if (!user) return;
    setBannerMessage(null);
    const created = await createLostFoundItem(user, input);
    if (autoScan) {
      try {
        const matched = await runAutonomousScanForItem(created, [created, ...items]);
        if (matched.length > 0) {
          setBannerMessage({
            tone: 'success',
            text: `Report published. Autonomous agent found ${matched.length} high-confidence ${matched.length === 1 ? 'match' : 'matches'} and drafted verification questions.`,
            matchId: matched[0].id,
          });
        } else {
          setBannerMessage({
            tone: 'info',
            text: `Report "${created.title}" published and indexed. No immediate matches yet—we will monitor new reports.`,
          });
        }
      } catch (err) {
        setBannerMessage({
          tone: 'error',
          text: `Report saved, but automatic matching encountered an error: ${
            err instanceof Error ? err.message : 'Unknown error'
          }`,
        });
      }
    } else {
      setBannerMessage({
        tone: 'success',
        text: `Report "${created.title}" saved to the catalog.`,
      });
    }
    return created;
  };

  const handleDeleteItem = async (item: LostFoundItem) => {
    setBannerMessage(null);
    try {
      await deleteItemReport(item.id);
      setBannerMessage({ tone: 'info', text: `Removed "${item.title}" from the catalog.` });
    } catch (err) {
      setBannerMessage({
        tone: 'error',
        text: err instanceof Error ? err.message : 'Could not delete item.',
      });
    }
  };

  const openMatchCase = (matchId: string) => {
    setSelectedMatchId(matchId);
    setActiveView('matches');
    setMobileNavOpen(false);
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Initializing workspace...
        </div>
      </div>
    );
  }

  if (!user) {
    return <LandingGate />;
  }

  const navItems: Array<{
    id: WorkspaceView;
    label: string;
    icon: typeof LayoutDashboard;
    count?: number;
  }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'catalog', label: 'Catalog', icon: PackageSearch, count: items.length },
    {
      id: 'matches',
      label: 'Matches & Recovery',
      icon: GitCompareArrows,
      count: matches.filter((m) => m.status !== 'dismissed' && m.status !== 'recovered').length,
    },
    { id: 'notifications', label: 'Notifications', icon: Bell, count: unreadCount },
  ];

  const breadcrumbLabel =
    activeView === 'overview'
      ? 'Overview'
      : activeView === 'catalog'
        ? 'Lost & Found Catalog'
        : activeView === 'matches'
          ? selectedMatch
            ? `Matches & Recovery / ${selectedMatch.lostItemTitle}`
            : 'Matches & Recovery'
          : 'Notifications';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-64 shrink-0 bg-white border-r border-slate-200 sticky top-0 h-screen">
        <div className="h-16 px-6 flex items-center border-b border-slate-200">
          <button
            type="button"
            onClick={() => {
              setSelectedMatchId(null);
              setActiveView('overview');
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
          >
            Reclaim
          </button>
        </div>

        <nav className="flex-1 p-4 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveView(item.id);
                  if (item.id !== 'matches') setSelectedMatchId(null);
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-slate-100 text-slate-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      item.id === 'notifications' && unreadCount > 0
                        ? 'text-blue-700 font-semibold'
                        : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 space-y-3">
          <div className="px-2">
            <div className="text-xs font-semibold text-slate-900 truncate">
              {user.displayName || 'Workspace Member'}
            </div>
            <div className="text-[11px] text-slate-500 truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={() => void signOutUser()}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white border-r border-slate-200 h-full flex flex-col z-10">
            <div className="h-16 px-5 flex items-center justify-between border-b border-slate-200">
              <span className="font-display text-lg font-bold tracking-tight text-slate-900">
                Reclaim
              </span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Close navigation"
                className="p-2 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveView(item.id);
                      if (item.id !== 'matches') setSelectedMatchId(null);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-sm font-medium rounded-lg ${
                      active ? 'bg-slate-100 text-slate-900' : 'text-slate-600'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4 text-slate-500" />
                      {item.label}
                    </span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs tabular-nums text-slate-500">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200">
              <button
                type="button"
                onClick={() => void signOutUser()}
                className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Contextual Workspace Top Bar */}
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-4 sticky top-0 z-20">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-xs text-slate-500 truncate">
              <span className="hidden sm:inline font-medium text-slate-400">Reclaim</span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="font-medium text-slate-900 truncate">{breadcrumbLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => {
                setReportDefaultType('lost');
                setReportModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Report Item
            </button>
          </div>
        </header>

        <main className="flex-1 max-w-6xl w-full mx-auto px-6 py-8 space-y-8">
          {/* Global Workflow Feedback Banner */}
          {bannerMessage && (
            <div
              className={`flex flex-wrap items-center justify-between gap-4 px-4 py-3 text-xs rounded-lg border ${
                bannerMessage.tone === 'error'
                  ? 'bg-red-50 border-red-200 text-red-800'
                  : bannerMessage.tone === 'success'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                    : 'bg-blue-50 border-blue-200 text-blue-900'
              }`}
            >
              <span className="leading-relaxed">{bannerMessage.text}</span>
              <div className="flex items-center gap-3 shrink-0">
                {bannerMessage.matchId && (
                  <button
                    type="button"
                    onClick={() => openMatchCase(bannerMessage.matchId!)}
                    className="font-semibold underline hover:no-underline whitespace-nowrap"
                  >
                    Open match workflow
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setBannerMessage(null)}
                  aria-label="Dismiss notice"
                  className="text-current opacity-60 hover:opacity-100"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* VIEW: MATCH DETAIL WORKSPACE */}
          {activeView === 'matches' && selectedMatch ? (
            <MatchDetailWorkspace
              user={user}
              match={selectedMatch}
              lostItem={itemMap.get(selectedMatch.lostItemId)}
              foundItem={itemMap.get(selectedMatch.foundItemId)}
              onBack={() => setSelectedMatchId(null)}
            />
          ) : activeView === 'overview' ? (
            /* VIEW: OVERVIEW */
            <div className="space-y-8">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
                    Recovery Operations Overview
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Autonomous multimodal matching across reported lost and found items.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {items.length === 0 && !profile?.seededDemo && (
                    <button
                      type="button"
                      onClick={handleLoadSampleCases}
                      disabled={seedingDemo || fullScanRunning}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {seedingDemo ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Database className="w-3.5 h-3.5 text-slate-500" />
                      )}
                      Load Sample Cases
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleRunFullWorkspaceScan()}
                    disabled={fullScanRunning || items.length < 2}
                    className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                  >
                    {fullScanRunning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ScanSearch className="w-3.5 h-3.5" />
                    )}
                    {fullScanRunning ? 'Scanning pairs...' : 'Run Autonomous Match Scan'}
                  </button>
                </div>
              </div>

              {/* 4-Column Tabular KPI Strip (Single Elevation, Hairline Dividers) */}
              <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
                {[
                  { label: 'Active Reports', value: stats.openReports, note: 'Lost & found open' },
                  { label: 'Pending Verification', value: stats.activeMatches, note: 'AI matches awaiting proof' },
                  { label: 'Verified Handoffs', value: stats.verifiedHandoffs, note: 'Ready for public pickup' },
                  { label: 'Items Recovered', value: stats.recoveredCount, note: 'Confirmed via release code' },
                ].map((kpi) => (
                  <div key={kpi.label} className="p-5">
                    <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
                    <div className="mt-2 font-mono text-3xl font-semibold tabular-nums text-slate-900">
                      {loadingData ? '—' : kpi.value}
                    </div>
                    <div className="mt-1 text-xs text-slate-500">{kpi.note}</div>
                  </div>
                ))}
              </div>

              {/* Empty Onboarding State */}
              {!loadingData && items.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-4">
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Your Lost &amp; Found registry is empty
                  </h2>
                  <p className="text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
                    Submit a Lost or Found item report with a photo, or load six realistic sample cases (three paired items with photographs) to test autonomous visual matching, blind ownership verification, and handoff recovery end-to-end.
                  </p>
                  <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={handleLoadSampleCases}
                      disabled={seedingDemo || fullScanRunning}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
                    >
                      {seedingDemo || fullScanRunning ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Database className="w-4 h-4" />
                      )}
                      {seedingDemo
                        ? 'Loading sample cases...'
                        : fullScanRunning
                          ? 'Running autonomous AI matching...'
                          : 'Load 6 Sample Cases & Run AI Match'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReportDefaultType('lost');
                        setReportModalOpen(true);
                      }}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      Log First Report
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Active Matches Queue */}
                  <section className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-lg font-semibold text-slate-900">
                        Priority Matches &amp; Verification Queue
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveView('matches')}
                        className="text-xs font-medium text-blue-700 hover:underline"
                      >
                        View all matches
                      </button>
                    </div>

                    {matches.filter((m) => m.status !== 'dismissed').length === 0 ? (
                      <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-wrap items-center justify-between gap-4">
                        <div className="text-sm text-slate-600">
                          No matches queued yet. Run the autonomous match scan to compare open Lost and Found items across photos, locations, and timestamps.
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleRunFullWorkspaceScan()}
                          disabled={fullScanRunning}
                          className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                        >
                          {fullScanRunning ? 'Scanning...' : 'Run AI Match Scan'}
                        </button>
                      </div>
                    ) : (
                      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                        {matches
                          .filter((m) => m.status !== 'dismissed')
                          .slice(0, 5)
                          .map((m) => {
                            const meta = matchStatusMeta(m.status);
                            return (
                              <div
                                key={m.id}
                                className="p-4 sm:px-6 flex flex-wrap items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                              >
                                <div className="flex items-center gap-4 min-w-0">
                                  <div className="flex -space-x-2 shrink-0">
                                    <ItemImage
                                      src={m.lostImageUrl}
                                      alt={m.lostItemTitle}
                                      className="w-12 h-12 rounded-lg border-2 border-white"
                                    />
                                    <ItemImage
                                      src={m.foundImageUrl}
                                      alt={m.foundItemTitle}
                                      className="w-12 h-12 rounded-lg border-2 border-white"
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-sm font-semibold text-slate-900 truncate">
                                      {m.lostItemTitle}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                                      <span className={`font-medium ${meta.color}`}>{meta.label}</span>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono tabular-nums text-slate-700">
                                        {m.overallConfidence}% match
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span className="truncate max-w-xs">{m.foundItemTitle}</span>
                                    </div>
                                  </div>
                                </div>

                                <button
                                  type="button"
                                  onClick={() => openMatchCase(m.id)}
                                  className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                                >
                                  {m.status === 'pending_verification'
                                    ? 'Verify Ownership'
                                    : m.status === 'verified' || m.status === 'handoff_scheduled'
                                      ? 'Coordinate Handoff'
                                      : 'Inspect Case'}
                                </button>
                              </div>
                            );
                          })}
                      </div>
                    )}
                  </section>

                  {/* Recent Catalog Items */}
                  <section className="space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="font-display text-lg font-semibold text-slate-900">
                        Recent Lost &amp; Found Intake
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveView('catalog')}
                        className="text-xs font-medium text-blue-700 hover:underline"
                      >
                        Browse full catalog
                      </button>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                      {items.slice(0, 6).map((item) => (
                        <article
                          key={item.id}
                          className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                        >
                          <ItemImage
                            src={item.imageUrl}
                            alt={item.title}
                            fallbackLabel={item.title}
                            className="w-full aspect-[4/3] border-b border-slate-200"
                          />
                          <div className="p-4 flex-1 flex flex-col">
                            <div className="flex items-center gap-2 text-xs text-slate-500">
                              <span
                                className={`font-semibold ${
                                  item.type === 'lost' ? 'text-red-700' : 'text-emerald-700'
                                }`}
                              >
                                {item.type === 'lost' ? 'Lost' : 'Found'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{formatRelativeTime(item.occurredAt)}</span>
                            </div>
                            <h3 className="font-display text-sm font-semibold text-slate-900 mt-1.5 line-clamp-1">
                              {item.title}
                            </h3>
                            <p className="text-xs text-slate-500 mt-1 line-clamp-1">
                              {item.locationName}
                            </p>
                            <div className="mt-auto pt-4 flex items-center justify-between border-t border-slate-100 mt-4">
                              <span className="text-xs text-slate-500 capitalize">{item.status}</span>
                              {item.status !== 'recovered' && (
                                <button
                                  type="button"
                                  disabled={scanningItemId === item.id}
                                  onClick={() => void handleScanSingleItem(item)}
                                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700 hover:text-blue-800 disabled:opacity-50"
                                >
                                  {scanningItemId === item.id ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <ScanSearch className="w-3.5 h-3.5" />
                                  )}
                                  {scanningItemId === item.id ? 'Scanning...' : 'Scan matches'}
                                </button>
                              )}
                            </div>
                          </div>
                        </article>
                      ))}
                    </div>
                  </section>
                </>
              )}
            </div>
          ) : activeView === 'catalog' ? (
            /* VIEW: CATALOG */
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
                    Lost &amp; Found Catalog
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Search intake records by description, color, or location and trigger targeted visual matching.
                  </p>
                </div>

                <div className="flex items-center gap-3">
                  {items.length === 0 && !profile?.seededDemo && (
                    <button
                      type="button"
                      onClick={handleLoadSampleCases}
                      disabled={seedingDemo}
                      className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      {seedingDemo ? 'Loading...' : 'Load Sample Cases'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setReportDefaultType('found');
                      setReportModalOpen(true);
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                  >
                    Log Found Item
                  </button>
                </div>
              </div>

              {/* Filter & Search Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                    {(['all', 'lost', 'found'] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setTypeFilter(tab)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap capitalize ${
                          typeFilter === tab
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {tab === 'all' ? 'All Items' : `${tab} Reports`}
                      </button>
                    ))}
                  </div>

                  <select
                    aria-label="Filter by category"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value as 'all' | ItemCategory)}
                    className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="all">All Categories</option>
                    {ITEM_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search title, color, location..."
                    className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              {filteredItems.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                  <p className="text-sm font-medium text-slate-800">
                    No items match the current filters.
                  </p>
                  <p className="text-xs text-slate-500">
                    Clear your search criteria or log a new Lost or Found report.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredItems.map((item) => (
                    <article
                      key={item.id}
                      className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
                    >
                      <ItemImage
                        src={item.imageUrl}
                        alt={item.title}
                        fallbackLabel={item.title}
                        className="w-full aspect-[4/3] border-b border-slate-200"
                      />
                      <div className="p-5 flex-1 flex flex-col">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span
                            className={`font-semibold ${
                              item.type === 'lost' ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {item.type === 'lost' ? 'Lost' : 'Found'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{item.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatRelativeTime(item.occurredAt)}</span>
                        </div>

                        <h2 className="font-display text-base font-semibold text-slate-900 mt-1.5">
                          {item.title}
                        </h2>
                        <p className="text-xs text-slate-500 mt-1">{item.locationName}</p>
                        <p className="text-xs text-slate-600 mt-2.5 line-clamp-3 leading-relaxed">
                          {item.description}
                        </p>

                        <div className="mt-4 pt-3 border-t border-slate-100 text-[11px] text-slate-500 space-y-1">
                          <div>
                            Color: <span className="text-slate-800 font-medium">{item.primaryColor}</span> · Material:{' '}
                            <span className="text-slate-800 font-medium">{item.material}</span>
                          </div>
                          {item.distinguishingMarks && (
                            <div className="truncate">
                              Marks: <span className="text-slate-700">{item.distinguishingMarks}</span>
                            </div>
                          )}
                        </div>

                        <div className="mt-auto pt-4 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-600 capitalize">
                            Status: {item.status}
                          </span>
                          <div className="flex items-center gap-2">
                            {item.reporterId === user.uid && item.status !== 'recovered' && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteItem(item)}
                                aria-label={`Delete ${item.title}`}
                                className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {item.status !== 'recovered' && (
                              <button
                                type="button"
                                disabled={scanningItemId === item.id}
                                onClick={() => void handleScanSingleItem(item)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                              >
                                {scanningItemId === item.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <ScanSearch className="w-3.5 h-3.5" />
                                )}
                                {scanningItemId === item.id ? 'Matching...' : 'Run AI Match'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          ) : activeView === 'matches' ? (
            /* VIEW: MATCHES QUEUE */
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
                    Matches &amp; Ownership Verification
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Review autonomously paired Lost &amp; Found reports, answer ownership questions, and coordinate safe public handoffs.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleRunFullWorkspaceScan()}
                  disabled={fullScanRunning || items.length < 2}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap"
                >
                  {fullScanRunning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanSearch className="w-3.5 h-3.5" />
                  )}
                  {fullScanRunning ? 'Scanning pairs...' : 'Scan for New Matches'}
                </button>
              </div>

              <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {(
                  [
                    { id: 'active', label: 'All Active' },
                    { id: 'pending', label: 'Needs Verification' },
                    { id: 'verified', label: 'Verified & Handoff' },
                    { id: 'recovered', label: 'Recovered' },
                    { id: 'dismissed', label: 'Dismissed' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setMatchFilter(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      matchFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {filteredMatches.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-3">
                  <p className="text-sm font-medium text-slate-800">
                    No matches in this stage.
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Run an autonomous match scan to evaluate open Lost &amp; Found reports across visual similarity, location distance, and timeline alignment.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredMatches.map((m) => {
                    const meta = matchStatusMeta(m.status);
                    return (
                      <div
                        key={m.id}
                        className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-6"
                      >
                        <div className="flex items-start gap-4 min-w-0">
                          <div className="grid grid-cols-2 gap-1.5 w-32 shrink-0">
                            <ItemImage
                              src={m.lostImageUrl}
                              alt={m.lostItemTitle}
                              className="w-full aspect-square rounded-md border border-slate-200"
                            />
                            <ItemImage
                              src={m.foundImageUrl}
                              alt={m.foundItemTitle}
                              className="w-full aspect-square rounded-md border border-slate-200"
                            />
                          </div>

                          <div className="min-w-0 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                              <span className={`font-semibold ${meta.color}`}>{meta.label}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums font-semibold text-slate-900">
                                {m.overallConfidence}% overall
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                Visual {m.visualScore}% / Loc {m.locationScore}% / Time {m.timeScore}%
                              </span>
                            </div>
                            <h2 className="font-display text-base font-semibold text-slate-900">
                              {m.lostItemTitle}{' '}
                              <span className="text-slate-400 font-normal">↔</span>{' '}
                              {m.foundItemTitle}
                            </h2>
                            <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                              {m.reasoning}
                            </p>
                            {m.handoffCode && (
                              <div className="text-xs text-slate-600">
                                Pickup code:{' '}
                                <span className="font-mono font-semibold text-slate-900">
                                  {m.handoffCode}
                                </span>
                                {m.handoffLocation && ` · ${m.handoffLocation}`}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <button
                            type="button"
                            onClick={() => openMatchCase(m.id)}
                            className="px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                          >
                            {m.status === 'pending_verification'
                              ? 'Answer Verification Questions'
                              : m.status === 'verified' || m.status === 'handoff_scheduled'
                                ? 'Open Recovery Handoff'
                                : 'View Case Details'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : (
            /* VIEW: NOTIFICATIONS */
            <div className="space-y-6">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <h1 className="font-display text-2xl font-semibold text-slate-900 tracking-tight">
                    Notifications
                  </h1>
                  <p className="text-sm text-slate-500 mt-1">
                    Real-time updates when autonomous matches surface, ownership is verified, or pickups are scheduled.
                  </p>
                </div>

                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      notifications
                        .filter((n) => !n.read)
                        .forEach((n) => void markNotificationRead(n.id));
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    Mark all read
                  </button>
                )}
              </div>

              {notifications.length === 0 ? (
                <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
                  <p className="text-sm font-medium text-slate-800">No notifications yet.</p>
                  <p className="text-xs text-slate-500">
                    Alerts appear here automatically whenever the AI agent identifies a match or advances a verification case.
                  </p>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
                  {notifications.map((notif) => (
                    <div
                      key={notif.id}
                      className={`p-5 flex flex-wrap items-start justify-between gap-4 transition-colors ${
                        notif.read ? 'bg-white' : 'bg-blue-50/35'
                      }`}
                    >
                      <div className="space-y-1 max-w-2xl">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`font-semibold ${
                              notif.read ? 'text-slate-700' : 'text-slate-900'
                            }`}
                          >
                            {notif.title}
                          </span>
                          {!notif.read && (
                            <span className="text-[11px] font-medium text-blue-700">· Unread</span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 leading-relaxed">{notif.body}</p>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        {!notif.read && (
                          <button
                            type="button"
                            onClick={() => void markNotificationRead(notif.id)}
                            className="text-xs font-medium text-slate-500 hover:text-slate-900 whitespace-nowrap"
                          >
                            Mark read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (!notif.read) void markNotificationRead(notif.id);
                            openMatchCase(notif.matchId);
                          }}
                          className="px-3.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap"
                        >
                          Open Case
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Report Lost / Found Modal */}
      <ReportItemModal
        isOpen={reportModalOpen}
        defaultType={reportDefaultType}
        onClose={() => setReportModalOpen(false)}
        onSubmit={handleCreateReport}
      />
    </div>
  );
}
