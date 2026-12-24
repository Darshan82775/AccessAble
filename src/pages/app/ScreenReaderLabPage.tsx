import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  ClipboardCheck,
  Focus,
  Heading,
  Keyboard,
  Landmark,
  Radio,
} from 'lucide-react';
import { PageTransition } from '@/components/motion/MotionPrimitives';
import { AssessmentContextBar } from '@/components/layout/AssessmentContextBar';
import { PageHeader } from '@/components/layout/PageHeader';
import { BackendNotice } from '@/components/ui/BackendNotice';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/Tabs';
import { useBackendResource } from '@/hooks/useBackendResource';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { cn } from '@/lib/utils';
import { assessmentsService } from '@/services/assessmentsService';
import { screenReaderService } from '@/services/repairsService';
import { useAppState } from '@/state/AppStateContext';
import type {
  AssessmentRecord,
  ScreenReaderNode,
  ScreenReaderSnapshot,
} from '@/types/accessibility';

const MANUAL_AT_CHECKLIST = [
  {
    id: 'nvda-nav',
    label: 'Navigate primary landmarks and headings using NVDA (H / D keys) or VoiceOver Rotor.',
  },
  {
    id: 'at-actions',
    label: 'Verify every icon-only or dynamic button announces its name, role, and state changes.',
  },
  {
    id: 'at-live',
    label: 'Confirm status updates (e.g., Add to Cart, form validation errors) are announced without stealing focus.',
  },
  {
    id: 'at-modal',
    label: 'Test modal dialogs and dropdown menus with screen reader browse/focus mode + Escape.',
  },
];

function flattenTreeNodes(nodes: ScreenReaderNode[]): ScreenReaderNode[] {
  const flattened: ScreenReaderNode[] = [];
  const visit = (list: ScreenReaderNode[]) => {
    for (const node of list) {
      flattened.push(node);
      if (Array.isArray(node.children) && node.children.length > 0) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return flattened;
}

export function ScreenReaderLabPage() {
  useDocumentTitle('Screen Reader Lab');
  const { activeAssessmentId, contextRevision } = useAppState();
  const [tab, setTab] = useState('properties');
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const fetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return {
        ok: true as const,
        data: {
          assessmentId: '',
          status: 'disabled' as const,
          capturedAt: null,
          pageUrl: '',
          tree: [],
          landmarks: [],
          headings: [],
          focusOrder: [],
          liveRegions: [],
        },
      };
    }
    return screenReaderService.getSnapshot(activeAssessmentId);
    // contextRevision ensures switching/updating assessments triggers a fresh snapshot fetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAssessmentId, contextRevision]);

  const snapshot = useBackendResource<ScreenReaderSnapshot>(fetcher);
  const data = snapshot.data;

  const detailFetcher = useCallback(async () => {
    if (!activeAssessmentId) {
      return { ok: true as const, data: null as AssessmentRecord | null };
    }
    return assessmentsService.getById(activeAssessmentId);
  }, [activeAssessmentId, contextRevision]);
  const activeDetail = useBackendResource<AssessmentRecord | null>(
    detailFetcher,
    (d) => !d,
  );
  const keyboardAudit = activeDetail.data?.keyboardAudit;
  const keyboardAuditStatus = activeDetail.data?.keyboardAuditStatus;
  const [speakingNodeId, setSpeakingNodeId] = useState<string | null>(null);

  const handleSpeakNodePreview = (node: ScreenReaderNode) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(
      `${node.accessibleName ? `${node.accessibleName}, ` : 'unlabelled '}${node.role}${node.focusable ? ', interactive' : ''}`,
    );
    utterance.rate = 1;
    utterance.onend = () => setSpeakingNodeId(null);
    utterance.onerror = () => setSpeakingNodeId(null);
    setSpeakingNodeId(node.id);
    window.speechSynthesis.speak(utterance);
  };

  useEffect(() => {
    setSelectedNodeId(null);
  }, [activeAssessmentId]);

  useEffect(() => {
    if (!activeAssessmentId || data?.status !== 'pending') return;
    const timer = window.setTimeout(() => {
      void snapshot.reload();
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [activeAssessmentId, data?.status, snapshot]);

  const treeNodes = useMemo(
    () => (data?.tree ? flattenTreeNodes(data.tree) : []),
    [data?.tree],
  );
  const selectedNode: ScreenReaderNode | null =
    treeNodes.find((n) => n.id === selectedNodeId) ?? treeNodes[0] ?? null;

  const isInitialLoading =
    snapshot.status === 'loading' && data?.assessmentId !== activeAssessmentId;

  const toggleChecklist = (id: string) => {
    setCheckedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <PageTransition className="space-y-6">
      <PageHeader
        title="Screen Reader Lab"
        description="Inspect computed accessible names, roles, descriptions, states, headings, landmarks, keyboard focus order, live regions, and manual AT verification checklists."
        badge={
          <Badge tone={data?.status === 'ready' ? 'emerald' : 'electric'}>
            {data?.status === 'ready' && data.pageUrl
              ? `Captured: ${data.pageUrl}`
              : 'Accessibility Tree Inspector'}
          </Badge>
        }
      />

      <AssessmentContextBar />

      {/* Explicit Assistive Technology Limitation Notice */}
      <div
        role="note"
        className="flex items-start gap-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-100"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
        <p className="leading-relaxed">
          <strong>Important testing boundary:</strong> Screen Reader Preview is a{' '}
          <strong>semantics-based preview</strong> derived from Chromium/Playwright accessibility
          snapshots. It is <strong>not a recording or guarantee</strong> of actual NVDA, JAWS, or
          VoiceOver output. Complete the manual assistive-technology checklist before final sign-off.
        </p>
      </div>

      {!activeAssessmentId && (
        <EmptyState
          icon={AudioWaveform}
          title="No assessment selected"
          description="Select a project and assessment from the bar above or run a new assessment to inspect the rendered page's accessibility tree, landmarks, heading outline, focus order, and live regions."
        />
      )}

      {activeAssessmentId && snapshot.status === 'error' && (
        <BackendNotice
          title={
            snapshot.error?.code === 'NOT_FOUND'
              ? 'Selected assessment was not found'
              : 'Snapshot unavailable for selected assessment'
          }
          description={
            snapshot.error?.message ||
            'Could not retrieve the accessibility snapshot for the active assessment.'
          }
          integrationTarget="Express (/api/v1/assessments/:id/screen-reader-snapshot)"
          error={snapshot.error}
          onRetry={() => void snapshot.reload()}
        />
      )}

      <Tabs value={tab} onValueChange={setTab}>
        <TabsList className="w-full justify-start">
          <TabsTrigger value="properties">
            <AudioWaveform className="h-3.5 w-3.5" aria-hidden="true" />
            Name, Role, State &amp; Preview
          </TabsTrigger>
          <TabsTrigger value="headings">
            <Heading className="h-3.5 w-3.5" aria-hidden="true" />
            Heading Structure ({data?.headings.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="landmarks">
            <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
            Landmarks ({data?.landmarks.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="focus">
            <Focus className="h-3.5 w-3.5" aria-hidden="true" />
            Focus Order ({data?.focusOrder.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="live">
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            Live Regions ({data?.liveRegions.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="checklist">
            <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Manual AT Checklist
          </TabsTrigger>
        </TabsList>

        <TabsContent value="properties">
          <div className="grid gap-6 lg:grid-cols-12">
            <Card className="lg:col-span-7">
              <CardHeader>
                <CardTitle>Computed Accessibility Tree &amp; Semantics Preview</CardTitle>
                <CardDescription>
                  Select a node to inspect computed accessible name, ARIA role, and focusability.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {isInitialLoading ? (
                  <Skeleton className="h-48 w-full" />
                ) : !activeAssessmentId ? (
                  <EmptyState
                    icon={AudioWaveform}
                    title="No assessment selected"
                    description="Select a project and assessment above or start a new assessment with Screen Reader Snapshot enabled."
                  />
                ) : snapshot.status === 'error' ? (
                  <EmptyState
                    icon={AlertTriangle}
                    title="Snapshot request failed"
                    description={
                      snapshot.error?.message ||
                      'Could not load the accessibility tree snapshot from the backend.'
                    }
                  />
                ) : data?.status === 'pending' ? (
                  <EmptyState
                    icon={AudioWaveform}
                    title="Capturing accessibility tree snapshot..."
                    description="Playwright is still running this assessment. The computed accessibility tree will appear automatically once scanning finishes."
                  />
                ) : data?.status === 'disabled' ? (
                  <EmptyState
                    icon={AudioWaveform}
                    title="Screen Reader Snapshot disabled"
                    description="Screen Reader Snapshot was turned off when this assessment was created. Run a new assessment with Screen Reader Snapshot enabled to inspect the accessibility tree."
                  />
                ) : data?.status === 'failed' ? (
                  <EmptyState
                    icon={AlertTriangle}
                    title="Accessibility snapshot failed"
                    description={
                      data.errorMessage ||
                      'This assessment did not produce a screen reader snapshot.'
                    }
                  />
                ) : treeNodes.length > 0 ? (
                  <ul className="max-h-96 space-y-1.5 overflow-y-auto pr-1 text-xs">
                    {treeNodes.map((node) => (
                      <li key={node.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedNodeId(node.id)}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors',
                            selectedNode?.id === node.id
                              ? 'border-indigo-500/50 bg-[#17203A] text-white'
                              : 'border-slate-800 bg-[#060913]/70 text-slate-300 hover:border-slate-700',
                          )}
                        >
                          <span className="truncate">
                            <span className="font-mono text-indigo-300">{node.role}</span>{' '}
                            <span>
                              {node.accessibleName
                                ? `"${node.accessibleName}"`
                                : '(no accessible name)'}
                            </span>
                          </span>
                          <span className="shrink-0 font-mono text-[10px] text-slate-400">
                            {node.selector}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : data?.legacyEmptyTree ? (
                  <EmptyState
                    icon={AudioWaveform}
                    title="Tree nodes unavailable on earlier snapshot"
                    description="This assessment was captured before computed accessibility tree node persistence was enabled. Structural summaries are still shown in Landmarks, Headings, and Focus Order tabs—run a new assessment to inspect the full tree."
                  />
                ) : (
                  <EmptyState
                    icon={AudioWaveform}
                    title="No semantic accessibility nodes captured"
                    description="The snapshot completed, but the rendered page exposed no semantic or focusable accessibility tree nodes."
                  />
                )}
              </CardContent>
            </Card>

            <Card className="lg:col-span-5">
              <CardHeader>
                <CardTitle>Selected Node &amp; Semantics Preview</CardTitle>
                <CardDescription>
                  Computed properties exposed by the rendered DOM accessibility snapshot.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <dl className="divide-y divide-slate-800/80 text-xs">
                  {[
                    ['Accessible Name', selectedNode ? (selectedNode.accessibleName ?? 'None (missing)') : '—'],
                    ['Computed Role', selectedNode?.role ?? '—'],
                    ['Accessible Description', selectedNode ? (selectedNode.description ?? 'None') : '—'],
                    ['Focusable', selectedNode ? (selectedNode.focusable ? 'Yes' : 'No') : '—'],
                    [
                      'States / Attributes',
                      selectedNode
                        ? Object.keys(selectedNode.states ?? {}).length > 0
                          ? Object.entries(selectedNode.states)
                              .map(([k, v]) => `${k}=${String(v)}`)
                              .join(', ')
                          : 'None'
                        : '—',
                    ],
                    ['DOM Selector', selectedNode?.selector ?? '—'],
                  ].map(([label, val]) => (
                    <div key={label} className="flex items-center justify-between gap-2 py-2.5">
                      <dt className="shrink-0 text-slate-400">{label}</dt>
                      <dd className="truncate font-mono text-slate-200">{val}</dd>
                    </div>
                  ))}
                </dl>

                <div className="rounded-lg border border-slate-800 bg-[#060913]/80 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-slate-200">Spoken Semantics Preview (Web Speech API)</p>
                    {selectedNode && typeof window !== 'undefined' && 'speechSynthesis' in window && (
                      <button
                        type="button"
                        onClick={() => handleSpeakNodePreview(selectedNode)}
                        className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-200 hover:bg-indigo-500/25"
                      >
                        <AudioWaveform className="h-3 w-3" aria-hidden="true" />
                        {speakingNodeId === selectedNode.id ? 'Speaking...' : 'Play Spoken Preview'}
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-slate-300">
                    {selectedNode ? (
                      <span className="font-mono text-sky-300">
                        &quot;
                        {selectedNode.accessibleName
                          ? `${selectedNode.accessibleName}, ${selectedNode.role}`
                          : selectedNode.role}
                        &quot;
                      </span>
                    ) : (
                      <span className="text-slate-400">
                        Example: Before &quot;Button&quot; → After &quot;Add to Cart, button&quot;
                      </span>
                    )}
                  </p>
                  <p className="mt-1.5 text-[10px] text-amber-300/80">
                    Advisory browser synthesis only — not an actual NVDA, JAWS, or VoiceOver screen-reader recording.
                  </p>
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="headings">
          <Card>
            <CardHeader>
              <CardTitle>Heading Structure (H1–H6)</CardTitle>
              <CardDescription>
                Verifies logical page hierarchy and flags skipped heading levels.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data?.headings.length ? (
                <ul className="space-y-2 text-xs">
                  {data.headings.map((h, i) => (
                    <li
                      key={`${h.selector}-${i}`}
                      style={{ paddingLeft: `${(h.level - 1) * 14}px` }}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-[#060913]/60 px-3 py-2"
                    >
                      <span>
                        <Badge tone="indigo" className="mr-2">
                          H{h.level}
                        </Badge>
                        <span className="text-slate-100">{h.text || '(empty heading)'}</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{h.selector}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={Heading}
                  title="No heading outline captured"
                  description="Captured heading hierarchies from Playwright snapshots will appear here."
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="landmarks">
          <Card>
            <CardHeader>
              <CardTitle>Landmark Regions</CardTitle>
              <CardDescription>
                Inspects banner, navigation, main, complementary, and contentinfo regions.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data?.landmarks.length ? (
                <ul className="divide-y divide-slate-800 text-xs">
                  {data.landmarks.map((l, i) => (
                    <li key={`${l.selector}-${i}`} className="flex items-center justify-between py-2.5">
                      <span>
                        <Badge tone="electric" className="mr-2">
                          {l.role}
                        </Badge>
                        <span className="text-slate-200">{l.label ?? 'Unlabelled landmark'}</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{l.selector}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={Landmark}
                  title="No landmarks captured"
                  description="Landmark structure diagnostics will appear once a live DOM snapshot is analyzed."
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="focus" className="space-y-4">
          {!keyboardAudit && keyboardAuditStatus && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">Keyboard Interaction Audit Status</CardTitle>
                    <CardDescription className="text-xs">
                      {keyboardAuditStatus === 'unsupported_source_only'
                        ? 'Live keyboard traversal was not run because this archive/repository uses uncompiled UI source without a built bundle (dist/). Static source keyboard rules still ran.'
                        : keyboardAuditStatus === 'not_run'
                          ? 'Real keyboard traversal was not run for this assessment (disabled or skipped due to execution budget).'
                          : 'Keyboard interaction traversal completed.'}
                    </CardDescription>
                  </div>
                  <Badge
                    tone={
                      keyboardAuditStatus === 'unsupported_source_only'
                        ? 'amber'
                        : 'neutral'
                    }
                  >
                    {keyboardAuditStatus.replace(/_/g, ' ')}
                  </Badge>
                </div>
              </CardHeader>
            </Card>
          )}
          {keyboardAudit && (
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle className="text-sm">Real Keyboard Interaction Recording (Live Tab Traversal)</CardTitle>
                    <CardDescription className="text-xs">
                      Actual Playwright Tab / Shift+Tab / Escape traversal sequence and focus-ring visibility check.
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {keyboardAuditStatus && (
                      <Badge tone={keyboardAuditStatus === 'completed' ? 'emerald' : 'amber'}>
                        {keyboardAuditStatus}
                      </Badge>
                    )}
                    <Badge tone={keyboardAudit.keyboardTrapsDetected > 0 ? 'rose' : 'emerald'}>
                      Traps: {keyboardAudit.keyboardTrapsDetected}
                    </Badge>
                    <Badge tone={keyboardAudit.shiftTabVerified ? 'emerald' : 'amber'}>
                      Shift+Tab: {keyboardAudit.shiftTabVerified ? 'Verified' : 'Unverified'}
                    </Badge>
                    <Badge tone={keyboardAudit.missingFocusIndicatorCount > 0 ? 'amber' : 'emerald'}>
                      No Focus Ring: {keyboardAudit.missingFocusIndicatorCount}
                    </Badge>
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                {keyboardAudit.tabSequence.length > 0 ? (
                  <ol className="max-h-72 space-y-1.5 overflow-y-auto text-xs">
                    {keyboardAudit.tabSequence.map((stop) => (
                      <li
                        key={stop.step}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/80 bg-[#060913]/60 px-3 py-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-indigo-300">Tab #{stop.step}</span>
                          <span className="font-mono text-slate-400">[{stop.role}]</span>
                          <span className="text-slate-100">{stop.name || '(unlabelled)'}</span>
                          {!stop.focusVisible && <Badge tone="amber">No focus outline</Badge>}
                          {!stop.visibleBox && <Badge tone="rose">Hidden focusable</Badge>}
                          {stop.trapped && <Badge tone="rose">Keyboard trap</Badge>}
                        </div>
                        <span className="font-mono text-[11px] text-slate-400">{stop.selector}</span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-xs text-slate-400">No Tab stops activated during keyboard traversal recording.</p>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader>
              <CardTitle>Focus Inspection &amp; Keyboard Navigation Order (DOM Snapshot)</CardTitle>
              <CardDescription>
                Traces sequential focusable controls discovered in DOM order.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data?.focusOrder.length ? (
                <ol className="max-h-96 space-y-1.5 overflow-y-auto text-xs">
                  {data.focusOrder.map((stop) => (
                    <li
                      key={`${stop.order}-${stop.selector}`}
                      className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#060913]/60 px-3 py-2"
                    >
                      <span>
                        <span className="mr-2 font-mono text-indigo-300">#{stop.order}</span>
                        <span className="font-mono text-slate-400">[{stop.role}]</span>{' '}
                        <span className="text-slate-100">
                          {stop.name ?? '(missing accessible name)'}
                        </span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{stop.selector}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <EmptyState
                  icon={Keyboard}
                  title="No keyboard traversal trace yet"
                  description="Enable Keyboard Traversal Audit on a Playwright assessment to inspect sequential focus stops."
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="live">
          <Card>
            <CardHeader>
              <CardTitle>Live Regions, Dynamic Announcements &amp; Form Errors</CardTitle>
              <CardDescription>
                Detects <code className="font-mono">aria-live</code> regions and status nodes.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {data?.liveRegions.length ? (
                <ul className="divide-y divide-slate-800 text-xs">
                  {data.liveRegions.map((lr, i) => (
                    <li key={`${lr.selector}-${i}`} className="flex items-center justify-between py-2.5">
                      <span>
                        <Badge tone={lr.mode === 'assertive' ? 'amber' : 'indigo'} className="mr-2">
                          {lr.mode}
                        </Badge>
                        <span className="text-slate-200">{lr.currentText || '(empty)'}</span>
                      </span>
                      <span className="font-mono text-[11px] text-slate-400">{lr.selector}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState
                  icon={Radio}
                  title="No live regions recorded"
                  description="Live-region nodes and form validation announcement checks will populate from browser snapshots."
                />
              )}
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="checklist">
          <Card>
            <CardHeader>
              <CardTitle>Manual Assistive-Technology Validation Checklist</CardTitle>
              <CardDescription>
                Browser automation alone never proves real screen-reader usability. Track manual
                NVDA, JAWS, and VoiceOver checks here.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {MANUAL_AT_CHECKLIST.map((item) => {
                const checked = Boolean(checkedItems[item.id]);
                return (
                  <label
                    key={item.id}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-slate-800 bg-[#060913]/80 p-3.5 text-xs text-slate-200 hover:border-slate-700"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleChecklist(item.id)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-600 accent-indigo-500"
                    />
                    <span className={checked ? 'line-through text-slate-400' : ''}>
                      {item.label}
                    </span>
                  </label>
                );
              })}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </PageTransition>
  );
}
