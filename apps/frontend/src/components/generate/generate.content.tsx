'use client';

import { FC, useState, useCallback } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
// Phosphor Light icons (Eteya blueprint utility-icon-system)
import {
  ArrowRight,
  Check,
  Warning,
  CircleNotch,
  ClipboardText,
} from '@phosphor-icons/react';
import { PreviewCard } from './preview.card';

type Stage = 'idle' | 'previewing' | 'reviewing' | 'approving' | 'done' | 'error';

interface PreviewResult {
  request_id: string;
  topic: string;
  runId: string;
  texts: Record<string, string>;
  visualBrief?: VisualBrief;
  threadsTopicTag?: string;
  charCounts: Record<string, number>;
  warnings: string[];
  validationOk: boolean;
  generatedAt: string;
}

interface VisualBriefPlatform {
  theme: string;
  format: 'single_image' | 'carousel' | string;
  visualRecommendation?: string;
  reason?: string;
  visualGoal?: string;
  whatToCreate?: string;
  chatgptPrompt?: string;
  claudePrompt?: string;
  avoid?: string[];
  checklist?: string[];
}

interface VisualBriefPlatforms {
  linkedin?: VisualBriefPlatform;
  instagram?: VisualBriefPlatform;
  x?: VisualBriefPlatform;
  threads?: VisualBriefPlatform;
  bluesky?: VisualBriefPlatform;
  facebook?: VisualBriefPlatform;
}

interface VisualBrief {
  platforms?: VisualBriefPlatforms;
  // Legacy fields (fallback support)
  recommendedTheme?: string;
  themeReason?: string;
  format?: 'single_image' | 'carousel' | string;
  platformFit?: string[];
  visualGoal?: string;
  chatgptPrompt?: string;
  claudePrompt?: string;
  avoid?: string[];
  reviewChecklist?: string[];
}

interface ApproveResult {
  runId?: string;
  scheduledFor?: string;
  postizUrl?: string;
  succeededCount?: number;
  failedCount?: number;
  warnings?: string[];
  charCounts?: Record<string, number>;
}

const PLATFORM_NAMES: Record<string, string> = {
  linkedin: 'LinkedIn',
  instagram: 'Instagram',
  x: 'X',
  threads: 'Threads',
  bluesky: 'Bluesky',
  facebook: 'Facebook',
};

const PLATFORMS = [
  'linkedin',
  'instagram',
  'x',
  'threads',
  'bluesky',
  'facebook',
];

const ETEYA_THEMES = [
  'ETEYA Clean SaaS',
  'AI Education Carousel',
  'Founder Insight',
  'Trust / Authority',
  'Simple Explainer',
];

/** Normalise visualBrief: convert legacy global format to per-platform, fill defaults */
function normalizeVisualBrief(vb: VisualBrief | undefined): VisualBriefPlatforms {
  const empty: VisualBriefPlatform = {
    theme: 'Simple Explainer',
    format: 'single_image',
    visualRecommendation: '',
    reason: 'Fallback-tema eftersom modellen inte returnerade visual brief.',
    visualGoal: '',
    whatToCreate: '',
    chatgptPrompt: '',
    claudePrompt: '',
    avoid: [],
    checklist: [],
  };

  // Per-platform already — return as-is with defaults for missing platforms
  if (vb?.platforms) {
    const p: VisualBriefPlatforms = {};
    for (const key of PLATFORMS) {
      const src = vb.platforms[key as keyof VisualBriefPlatforms];
      if (src && typeof src === 'object' && 'theme' in src) {
        p[key as keyof VisualBriefPlatforms] = {
          theme: ETEYA_THEMES.includes(src.theme) ? src.theme : 'Simple Explainer',
          format: src.format || 'single_image',
          visualRecommendation: src.visualRecommendation || '',
          reason: src.reason || '',
          visualGoal: src.visualGoal || '',
          whatToCreate: src.whatToCreate || '',
          chatgptPrompt: (src as any).chatgptPrompt || '',
          claudePrompt: (src as any).claudePrompt || '',
          avoid: Array.isArray(src.avoid) ? src.avoid : [],
          checklist: Array.isArray(src.checklist) ? src.checklist : [],
        };
      } else {
        p[key as keyof VisualBriefPlatforms] = { ...empty };
      }
    }
    return p;
  }

  // Legacy global format — convert to per-platform using old fields
  const legacy = vb || {};
  const theme = ETEYA_THEMES.includes(legacy.recommendedTheme || '') ? legacy.recommendedTheme! : 'Simple Explainer';
  const fmt = legacy.format || 'single_image';
  const goal = legacy.visualGoal || '';
  const gpt = legacy.chatgptPrompt || '';
  const claude = legacy.claudePrompt || '';
  const avoidList = Array.isArray(legacy.avoid) ? legacy.avoid : [];
  const checkList = Array.isArray(legacy.reviewChecklist) ? legacy.reviewChecklist : [];
  const reason = legacy.themeReason || 'Konverterad från global visual brief.';
  const platformFit = Array.isArray(legacy.platformFit) ? legacy.platformFit : PLATFORMS;

  const p: VisualBriefPlatforms = {};
  for (const key of PLATFORMS) {
    const isFit = platformFit.includes(key);
    p[key as keyof VisualBriefPlatforms] = {
      theme: isFit ? theme : 'Simple Explainer',
      format: (key === 'linkedin' || key === 'instagram') && isFit ? (fmt === 'carousel' ? 'carousel' : 'single_image') : 'single_image',
      visualRecommendation: isFit ? `Skapa en ${fmt === 'carousel' ? 'carousel' : 'bild'} i temat ${theme}` : '',
      reason: isFit ? reason : `${PLATFORM_NAMES[key]} har ingen visual brief från modellen.`,
      visualGoal: isFit ? goal : '',
      whatToCreate: isFit ? `1 ${fmt === 'carousel' ? 'carousel med 5-8 slides' : 'bild 1080x1080px'}` : '',
      chatgptPrompt: isFit ? gpt : '',
      claudePrompt: isFit ? claude : '',
      avoid: isFit ? avoidList : [],
      checklist: isFit ? checkList : [],
    };
  }
  return p;
}

const copyToClipboard = async (text: string) => {
  if (!text) return;
  await navigator.clipboard?.writeText(text);
};

const VisualBriefPanel: FC<{ visualBrief?: VisualBrief }> = ({ visualBrief }) => {
  const platforms = normalizeVisualBrief(visualBrief);
  if (!platforms) return null;

  return (
    <div className="flex flex-col gap-[16px]">
      <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
        Visual brief · manuell bildproduktion per plattform
      </div>
      {PLATFORMS.map((platform) => {
        const vb = platforms[platform as keyof VisualBriefPlatforms];
        if (!vb) return null;
        const avoid = vb.avoid ?? [];
        const checklist = vb.checklist ?? [];

        return (
          <div
            key={platform}
            className="rounded-[10px] bg-newBgColorInner border border-etBorderDefault p-[18px] flex flex-col gap-[12px]"
          >
            {/* Platform header */}
            <div className="flex items-start justify-between gap-[16px]">
              <div className="flex flex-col gap-[4px]">
                <div className="text-[14px] font-[700] text-etTextPrimary">
                  {PLATFORM_NAMES[platform]}
                </div>
                <div className="text-[13px] text-etTextMuted leading-[1.5]">
                  {vb.visualRecommendation || vb.reason || 'Ingen visual brief för denna plattform.'}
                </div>
              </div>
              <div className="flex items-center gap-[8px]">
                <div className="px-[10px] py-[6px] rounded-[6px] bg-[#0F0E0E] border border-etBorderSubtle text-[11px] font-[650] uppercase tracking-[0.08em] text-etTextSecondary">
                  {vb.format === 'carousel' ? 'Carousel' : 'Single image'}
                </div>
                <div className="px-[10px] py-[6px] rounded-[6px] bg-[#0F0E0E] border border-etBorderSubtle text-[11px] font-[500] text-etTextSecondary">
                  {vb.theme}
                </div>
              </div>
            </div>

            {/* visualGoal + whatToCreate */}
            {(vb.visualGoal || vb.whatToCreate) && (
              <div className="flex flex-col gap-[4px]">
                {vb.visualGoal && (
                  <p className="text-[13px] text-etTextSecondary leading-[1.5]">
                    <span className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">Mål: </span>
                    {vb.visualGoal}
                  </p>
                )}
                {vb.whatToCreate && (
                  <p className="text-[13px] text-etTextSecondary leading-[1.5]">
                    <span className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">Skapa: </span>
                    {vb.whatToCreate}
                  </p>
                )}
              </div>
            )}

            {/* Prompt cards — ChatGPT + Claude side by side */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
              <div className="flex flex-col gap-[8px]">
                <div className="flex items-center justify-between gap-[8px]">
                  <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
                    Skapa i ChatGPT
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(vb.chatgptPrompt || '')}
                    className="flex items-center gap-[6px] text-[11px] font-[650] text-etTextMuted hover:text-etTextPrimary transition-colors"
                  >
                    <ClipboardText size={14} weight="light" />
                    Kopiera
                  </button>
                </div>
                <div className="min-h-[100px] rounded-[8px] bg-[#0F0E0E] border border-etBorderSubtle p-[12px] text-[12px] leading-[1.5] text-etTextSecondary whitespace-pre-wrap">
                  {vb.chatgptPrompt || 'Saknas'}
                </div>
              </div>

              <div className="flex flex-col gap-[8px]">
                <div className="flex items-center justify-between gap-[8px]">
                  <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
                    Skapa i Claude / Claude Code
                  </div>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(vb.claudePrompt || '')}
                    className="flex items-center gap-[6px] text-[11px] font-[650] text-etTextMuted hover:text-etTextPrimary transition-colors"
                  >
                    <ClipboardText size={14} weight="light" />
                    Kopiera
                  </button>
                </div>
                <div className="min-h-[100px] rounded-[8px] bg-[#0F0E0E] border border-etBorderSubtle p-[12px] text-[12px] leading-[1.5] text-etTextSecondary whitespace-pre-wrap">
                  {vb.claudePrompt || 'Saknas'}
                </div>
              </div>
            </div>

            {/* Avoid + Checklist */}
            {(avoid.length > 0 || checklist.length > 0) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-[12px]">
                {avoid.length > 0 && (
                  <div className="flex flex-col gap-[6px]">
                    <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
                      Undvik
                    </div>
                    <ul className="text-[12px] text-etTextSecondary leading-[1.6] list-disc pl-[18px]">
                      {avoid.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {checklist.length > 0 && (
                  <div className="flex flex-col gap-[6px]">
                    <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
                      Checklista
                    </div>
                    <ul className="text-[12px] text-etTextSecondary leading-[1.6] list-disc pl-[18px]">
                      {checklist.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

// Generate UUID v4 (no external lib)
function uuidv4(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

export const GenerateContent: FC = () => {
  const t = useT();

  const [stage, setStage] = useState<Stage>('idle');
  const [topic, setTopic] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Preview-state
  const [requestId] = useState(() => uuidv4());
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [editedTexts, setEditedTexts] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(PLATFORMS.map((p) => [p, true]))
  );

  // Approve-result
  const [approveResult, setApproveResult] = useState<ApproveResult | null>(null);
  const [pollElapsed, setPollElapsed] = useState(0); // sekunder sedan polling startade

  const handlePreview = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!topic.trim() || stage === 'previewing') return;

      setStage('previewing');
      setErrorMsg('');

      try {
        // PHASE 7J: Async-pattern. Trigga workflow → polla tills success.
        // Step 1: Trigga preview (returnerar IMMEDIATELY med queued)
        const response = await fetch('/api/preview-content', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            topic: topic.trim(),
            request_id: requestId,
          }),
        });

        if (!response.ok) {
          const data = await response.json().catch(() => ({}));
          throw new Error(data.error || `HTTP ${response.status}`);
        }

        const initial = await response.json();
        const queuedRunId: string | undefined =
          initial.runId ?? initial.request_id ?? requestId;
        if (!queuedRunId) {
          throw new Error('Inget runId returnerades från servern');
        }

        // Step 2: Poll /api/preview-status var 5:e sek (max 5 min)
        const startTime = Date.now();
        const TIMEOUT_MS = 5 * 60 * 1000;
        const POLL_INTERVAL = 5000;

        const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

        while (true) {
          if (Date.now() - startTime > TIMEOUT_MS) {
            throw new Error(
              'Timeout efter 5 minuter. Kimi-k2.6 har lagg. Försök igen om 5 min.'
            );
          }

          let statusData: any = null;
          try {
            const statusResp = await fetch(
              `/api/preview-status?runId=${encodeURIComponent(queuedRunId)}`,
              { method: 'GET', cache: 'no-store' }
            );
            if (statusResp.ok) {
              statusData = await statusResp.json();
            }
          } catch {
            // Network blip — fortsätt polla
          }

          if (statusData?.status === 'success') {
            const result = statusData.result;
            if (!result?.texts) {
              throw new Error(
                'Preview lyckades men saknar texter (race condition?)'
              );
            }
            const previewResult: PreviewResult = {
              request_id: result.request_id ?? requestId,
              topic: result.topic ?? topic.trim(),
              runId: result.runId ?? queuedRunId,
              texts: result.texts,
              visualBrief: result.visualBrief,
              threadsTopicTag: result.threadsTopicTag,
              charCounts: result.charCounts ?? {},
              warnings: result.warnings ?? [],
              validationOk: result.validationOk ?? true,
              generatedAt: result.generatedAt ?? new Date().toISOString(),
            };
            setPreview(previewResult);
            setEditedTexts({ ...previewResult.texts });
            setStage('reviewing');
            return;
          }
          if (statusData?.status === 'error') {
            throw new Error(
              statusData.failedNode
                ? `Fel i nod "${statusData.failedNode}": ${statusData.message ?? 'okänt fel'}`
                : statusData.message ?? 'Okänt fel i preview-workflow'
            );
          }
          // status === 'running' eller okänt → vänta + retry
          await sleep(POLL_INTERVAL);
        }
      } catch (err) {
        setStage('error');
        setErrorMsg(err instanceof Error ? err.message : 'Okänt fel');
      }
    },
    [topic, stage, requestId]
  );

  const handleApprove = useCallback(async () => {
    if (!preview || stage === 'approving') return;
    const selectedList = PLATFORMS.filter((p) => selected[p]);
    if (selectedList.length === 0) {
      setErrorMsg('Välj minst en plattform att schemalägga');
      return;
    }

    setStage('approving');
    setErrorMsg('');
    setPollElapsed(0);

    try {
      // Step 1: Trigger approve-workflow (returnerar IMMEDIATELY med runId)
      const response = await fetch('/api/approve-content', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: preview.request_id,
          topic: preview.topic,
          runId: preview.runId,
          edited_texts: editedTexts,
          selected_platforms: selectedList,
        }),
      });

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || `HTTP ${response.status}`);
      }

      const initial = await response.json();
      const queuedRunId: string | undefined =
        initial.runId ?? initial.request_id ?? preview.runId;
      if (!queuedRunId) {
        throw new Error('Inget runId returnerades från servern');
      }

      // Step 2: Poll /api/approve-status var 5:e sek (max 5 min)
      const startTime = Date.now();
      const TIMEOUT_MS = 5 * 60 * 1000;
      const POLL_INTERVAL = 5000;

      const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

      while (true) {
        const elapsed = Math.floor((Date.now() - startTime) / 1000);
        setPollElapsed(elapsed);

        if (Date.now() - startTime > TIMEOUT_MS) {
          throw new Error(
            'Timeout efter 5 minuter. Kolla manuellt i Postiz Calendar — drafts kan ha skapats ändå.'
          );
        }

        let data: any = null;
        try {
          const statusResp = await fetch(
            `/api/approve-status?runId=${encodeURIComponent(queuedRunId)}`,
            { method: 'GET', cache: 'no-store' }
          );
          if (statusResp.ok) {
            data = await statusResp.json();
          }
        } catch {
          // Network blip — fortsätt polla
        }

        if (data?.status === 'success') {
          setApproveResult(data.result || {});
          setStage('done');
          return;
        }
        if (data?.status === 'error') {
          throw new Error(
            data.failedNode
              ? `Fel i nod "${data.failedNode}": ${data.message ?? 'okänt fel'}`
              : data.message ?? 'Okänt fel i workflow'
          );
        }
        // status === 'running' eller okänt → vänta + retry
        await sleep(POLL_INTERVAL);
      }
    } catch (err) {
      setStage('error');
      setErrorMsg(err instanceof Error ? err.message : 'Okänt fel');
    }
  }, [preview, editedTexts, selected, stage]);

  const handleReset = () => {
    setStage('idle');
    setTopic('');
    setPreview(null);
    setEditedTexts({});
    setSelected(Object.fromEntries(PLATFORMS.map((p) => [p, true])));
    setApproveResult(null);
    setPollElapsed(0);
    setErrorMsg('');
  };

  const handleResetToAI = (platform: string) => {
    if (!preview) return;
    setEditedTexts((prev) => ({ ...prev, [platform]: preview.texts[platform] }));
  };

  const selectedCount = PLATFORMS.filter((p) => selected[p]).length;

  return (
    <div className="flex flex-1 flex-col p-[32px] gap-[24px] max-w-[920px] mx-auto w-full">
      {/* Header — Blueprint: "stora sammanhängande ytor" + "rader, sektioner, dividers FÖRE kort" */}
      <div className="flex items-start gap-[16px]">
        <div className="flex-1 flex flex-col gap-[8px]">
          {/* Eyebrow — Nova command-bar style */}
          <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
            BESLUTSCENTER · 1 ÄMNE → 6 PLATTFORMAR
          </div>
          {/* BIG TITLE — Nova dashboard-authority */}
          <h1 className="text-[40px] font-[700] leading-[1.1] tracking-tight">
            {t('generate_content', 'Generera innehåll')}
          </h1>
          <p className="text-[14px] text-etTextMuted leading-[1.5] max-w-[640px]">
            {stage === 'idle' &&
              'Skriv ett ämne. Få 6 plattform-versioner att granska innan du schemalägger.'}
            {stage === 'previewing' && 'Genererar preview… (~30 sek)'}
            {stage === 'reviewing' &&
              `Granska + edit innan schedule. ${selectedCount}/6 plattformar valda.`}
            {stage === 'approving' && 'Skapar drafts… (~3 min)'}
            {stage === 'done' && '✓ Drafts schemalagda!'}
          </p>
        </div>
        {stage !== 'idle' && stage !== 'previewing' && stage !== 'approving' && (
          <button
            onClick={handleReset}
            className="text-[11px] font-[650] text-etTextMuted hover:text-etTextPrimary uppercase tracking-[0.08em] transition-colors"
          >
            Börja om
          </button>
        )}
      </div>

      {/* STAGE: idle (form) — Mockup A Single-Column Refined */}
      {stage === 'idle' && (
        <form onSubmit={handlePreview} className="flex flex-col gap-[24px]">
          {/* Topic input */}
          <div className="flex flex-col gap-[10px]">
            <label htmlFor="topic" className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
              Skriv ditt ämne
            </label>
            <textarea
              id="topic"
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder='T.ex. "Det som tar dig 3 timmar tar mig 3 minuter. Vi byggde vår egen content-cockpit åt Eteya."'
              rows={6}
              className="w-full p-[16px] rounded-[10px] bg-newBgColorInner border border-etBorderDefault text-etTextPrimary placeholder:text-etTextMuted focus:border-etLimeCore focus:outline-none resize-none transition-colors"
              maxLength={500}
              autoFocus
            />
            <div className="text-[12px] text-etTextMuted text-right">
              {topic.length}/500
            </div>
          </div>

          {/* Divider */}
          <div className="h-px bg-etBorderSubtle" />

          {/* Platform chips — Nova-style status-indicators */}
          <div className="flex flex-col gap-[10px]">
            <div className="text-[11px] font-[650] text-etTextMuted uppercase tracking-[0.08em]">
              Var publiceras det?
            </div>
            <div className="flex flex-wrap gap-[8px]">
              {PLATFORMS.map((p) => (
                <div
                  key={p}
                  className="flex items-center gap-[6px] px-[12px] py-[6px] rounded-[6px] bg-newBgColorInner border border-etBorderSubtle text-[12px] font-[500] text-etTextSecondary"
                >
                  <span className="w-[5px] h-[5px] rounded-full bg-etLimeCore" />
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </div>
              ))}
            </div>
          </div>

          {/* Divider */}
          <div className="h-px bg-etBorderSubtle" />

          {/* Bottom-bar: meta vänster + CTA höger */}
          <div className="flex items-center justify-between gap-[16px]">
            <div className="flex flex-col gap-[2px]">
              <div className="text-[13px] text-etTextSecondary font-[500]">
                6 plattformar · text + visual brief · manuell bild
              </div>
              <div className="text-[11px] text-etTextMuted">
                Bilder skapas inte automatiskt. Du får promptar för ChatGPT och Claude.
              </div>
            </div>
            <button
              type="submit"
              disabled={!topic.trim()}
              className="flex items-center gap-[10px] px-[24px] py-[12px] rounded-[10px] bg-etLimeCore text-etTextInverse font-[650] text-[14px] tracking-[0.02em] hover:bg-etLimeDeep disabled:opacity-50 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
            >
              <span>Generera preview</span>
              <span className="text-[11px] font-[500] opacity-70">preview</span>
              <ArrowRight size={16} weight="bold" />
            </button>
          </div>
        </form>
      )}

      {/* STAGE: previewing (loading) */}
      {stage === 'previewing' && (
        <div className="flex flex-col gap-[16px]">
          <div className="rounded-[10px] bg-[#1A1919] border border-[#2b2a2a] p-[20px] flex items-center gap-[12px]">
            <CircleNotch size={20} weight="light" className="animate-spin text-[#A6D954]" />
            <div>
              <div className="font-[600]">Pass 1 (kimi) genererar 6 texter...</div>
              <div className="text-[12px] text-[#A0A0A0]">~25-30 sek</div>
            </div>
          </div>
          {/* Skeleton placeholders */}
          {PLATFORMS.map((p) => (
            <div
              key={p}
              className="rounded-[10px] bg-[#1A1919] border border-[#2b2a2a] p-[16px] animate-pulse"
            >
              <div className="h-[16px] bg-[#2b2a2a] rounded w-[120px] mb-[10px]"></div>
              <div className="h-[80px] bg-[#0F0E0E] rounded"></div>
            </div>
          ))}
        </div>
      )}

      {/* STAGE: reviewing (6 cards + approve) */}
      {stage === 'reviewing' && preview && (
        <div className="flex flex-col gap-[16px]">
          {preview.warnings && preview.warnings.length > 0 && (
            <div className="rounded-[8px] bg-[#FFA50020] border border-[#FFA500] p-[12px] text-[12px]">
              ⚠️ Warnings: {preview.warnings.join(' | ')}
            </div>
          )}

          {PLATFORMS.map((platform) => (
            <PreviewCard
              key={platform}
              platform={platform}
              aiOriginal={preview.texts[platform] || ''}
              currentText={editedTexts[platform] || ''}
              selected={selected[platform] ?? true}
              onTextChange={(text) =>
                setEditedTexts((prev) => ({ ...prev, [platform]: text }))
              }
              onSelectedChange={(sel) =>
                setSelected((prev) => ({ ...prev, [platform]: sel }))
              }
              onResetToAI={() => handleResetToAI(platform)}
            />
          ))}

          <VisualBriefPanel visualBrief={preview.visualBrief} />

          {/* Sticky bottom action-bar */}
          <div className="rounded-[10px] bg-[#0F1F0F] border border-[#A6D954] p-[16px] flex items-center justify-between sticky bottom-[16px]">
            <div className="flex flex-col">
              <div className="font-[700] text-[14px]">
                {selectedCount}/6 plattformar → drafts
              </div>
              <div className="text-[11px] text-[#A0A0A0]">
                Nästa steg: schemalägg text-only. Skapa visualler manuellt med promptarna ovan.
              </div>
            </div>
            <button
              onClick={handleApprove}
              disabled={selectedCount === 0}
              className="flex items-center gap-[8px] px-[24px] py-[12px] rounded-[10px] bg-[#A6D954] text-black font-[700] hover:bg-[#a8d800] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Check size={18} weight="light" />
              APPROVE & SCHEDULE
              <ArrowRight size={18} weight="light" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE: approving */}
      {stage === 'approving' && (
        <div className="rounded-[10px] bg-[#1A1919] border border-[#2b2a2a] p-[20px] flex flex-col gap-[12px]">
          <div className="flex items-center justify-between gap-[12px]">
            <div className="flex items-center gap-[12px]">
              <CircleNotch size={20} weight="light" className="animate-spin text-[#A6D954]" />
              <div className="font-[700]">
                Schemalägger text-only drafts...
              </div>
            </div>
            <div className="text-[13px] text-[#A0A0A0] tabular-nums">
              {Math.floor(pollElapsed / 60)}:{(pollElapsed % 60).toString().padStart(2, '0')} / ~3:00
            </div>
          </div>
          <div className="w-full h-[6px] bg-[#0F0E0E] rounded-full overflow-hidden">
            <div
              className="h-full bg-[#A6D954] transition-all duration-500"
              style={{ width: `${Math.min(100, (pollElapsed / 180) * 100)}%` }}
            />
          </div>
          <div className="text-[13px] text-[#A0A0A0] flex flex-col gap-[4px]">
            <div>→ n8n förbereder Postiz-payload</div>
            <div>→ Postiz schemalägger valda plattformar</div>
            <div>→ Bilder läggs till manuellt i Postiz efteråt</div>
          </div>
          <div className="text-[11px] text-[#666] mt-[8px]">
            Du kan stänga sidan — workflow:en körs i bakgrunden på servern. Öppnar du sidan igen försvinner status-tracking, men drafts skapas ändå.
          </div>
        </div>
      )}

      {/* STAGE: done */}
      {stage === 'done' && approveResult && (
        <div className="rounded-[10px] bg-[#0F1F0F] border border-[#A6D954] p-[20px] flex flex-col gap-[12px]">
          <div className="flex items-center gap-[8px] text-[#A6D954]">
            <Check size={24} weight="light" />
            <span className="font-[700] text-[18px]">
              {approveResult.succeededCount ?? 0} drafts schemalagda!
            </span>
          </div>
          {approveResult.scheduledFor && (
            <div className="text-[14px]">
              <span className="text-[#A0A0A0]">När: </span>
              <span className="font-[600]">{approveResult.scheduledFor}</span>
            </div>
          )}
          <div className="flex gap-[12px] mt-[8px]">
            <a
              href="/launches"
              className="px-[16px] py-[10px] rounded-[8px] bg-[#A6D954] text-black font-[700] text-[14px] hover:bg-[#a8d800]"
            >
              Visa i Calendar →
            </a>
            <button
              onClick={handleReset}
              className="px-[16px] py-[10px] rounded-[8px] border border-[#2b2a2a] text-white font-[600] text-[14px] hover:bg-[#1A1919]"
            >
              Generera igen
            </button>
          </div>
        </div>
      )}

      {/* STAGE: error */}
      {stage === 'error' && (
        <div className="rounded-[10px] bg-[#1F0F0F] border border-[#FF4444] p-[20px] flex flex-col gap-[8px]">
          <div className="flex items-center gap-[8px] text-[#FF6666]">
            <Warning size={20} weight="light" />
            <span className="font-[700]">Något gick fel</span>
          </div>
          <pre className="text-[12px] text-[#A0A0A0] whitespace-pre-wrap">
            {errorMsg}
          </pre>
          <button
            onClick={handleReset}
            className="self-start mt-[8px] px-[16px] py-[10px] rounded-[8px] border border-[#2b2a2a] text-white font-[600] text-[14px] hover:bg-[#1A1919]"
          >
            Försök igen
          </button>
        </div>
      )}
    </div>
  );
};
