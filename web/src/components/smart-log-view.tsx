import { ChevronDownIcon, ChevronRightIcon, CircleAlertIcon, LayersIcon, ShieldQuestionIcon, SparklesIcon, SquareTerminalIcon } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useInterfaceTranslation } from "../i18n/client";
import { cn } from "../lib/utils";
import { readTerminalLines, subscribeTerminalOutput } from "../terminals";
import {
  DEFAULT_FOLD_THRESHOLD,
  foldLogLines,
  foldLogText,
  MAX_SCAN_LINES,
  summarizeFoldSegments,
  type FoldSegment,
  type HighlightKind,
  type LogCategory,
} from "../terminalLogFolding";
import { Button } from "./ui/button";

const HIGHLIGHT_STYLE: Record<HighlightKind, { box: string; badge: string; icon: typeof SparklesIcon }> = {
  decision: {
    box: "border-l-2 border-primary bg-primary/10 text-foreground",
    badge: "bg-primary/20 text-foreground",
    icon: SparklesIcon,
  },
  approval: {
    box: "border-l-2 border-warning bg-warning/10 text-foreground",
    badge: "bg-warning/20 text-warning",
    icon: ShieldQuestionIcon,
  },
  error: {
    box: "border-l-2 border-destructive bg-destructive/10 text-foreground",
    badge: "bg-destructive/20 text-destructive",
    icon: CircleAlertIcon,
  },
};

function categoryLabelKey(category: LogCategory) {
  switch (category) {
    case "build":
      return "panes.logFold.category.build" as const;
    case "package":
      return "panes.logFold.category.package" as const;
    case "diff":
      return "panes.logFold.category.diff" as const;
    default:
      return "panes.logFold.category.output" as const;
  }
}

function highlightLabelKey(tone: HighlightKind) {
  switch (tone) {
    case "decision":
      return "panes.logFold.highlight.decision" as const;
    case "approval":
      return "panes.logFold.highlight.approval" as const;
    case "error":
      return "panes.logFold.highlight.error" as const;
  }
}

function FoldedAccordion({
  segment,
  open,
  onToggle,
}: {
  segment: Extract<FoldSegment, { kind: "folded" }>;
  open: boolean;
  onToggle: () => void;
}) {
  const { t } = useInterfaceTranslation();
  const Chevron = open ? ChevronDownIcon : ChevronRightIcon;
  return (
    <div
      className="min-w-0 overflow-hidden rounded-sm border border-hairline bg-code-block"
      data-log-fold-block={open ? "expanded" : "folded"}
      data-log-fold-category={segment.category}
    >
      <Button
        variant="ghost"
        size="sm"
        className="h-auto w-full justify-start gap-xs rounded-none px-sm py-xs text-left font-normal text-muted-foreground hover:text-foreground"
        aria-expanded={open}
        data-log-fold-trigger={segment.id}
        onClick={onToggle}
      >
        <Chevron aria-hidden="true" className="size-(--size-icon-sm) shrink-0" />
        <span className="shrink-0 rounded-xs bg-secondary px-xs py-xxs text-micro font-medium text-subtle-foreground">
          {t(categoryLabelKey(segment.category))}
        </span>
        <span className="shrink-0 text-micro text-muted-foreground">
          {t("panes.logFold.linesCount", { count: segment.lines.length })}
        </span>
        {segment.preview ? (
          <span className="min-w-0 flex-1 truncate font-mono text-micro text-muted-foreground">
            {segment.preview}
          </span>
        ) : null}
        <span className="shrink-0 text-micro text-subtle-foreground">
          {open ? t("panes.logFold.collapse") : t("panes.logFold.expand")}
        </span>
      </Button>
      {open ? (
        <pre
          className="m-none max-h-(--size-turn-card-answer) overflow-auto border-t border-hairline px-md py-sm font-mono text-caption leading-(--code-leading) text-subtle-foreground"
          data-log-fold-raw="true"
        >
          {segment.lines.join("\n")}
        </pre>
      ) : null}
    </div>
  );
}

function HighlightBlock({ segment }: { segment: Extract<FoldSegment, { kind: "highlight" }> }) {
  const { t } = useInterfaceTranslation();
  const look = HIGHLIGHT_STYLE[segment.tone];
  const Icon = look.icon;
  return (
    <div
      className={cn("flex min-w-0 flex-col gap-xxs rounded-r-sm px-sm py-xs", look.box)}
      data-log-highlight={segment.tone}
    >
      <div className="flex items-center gap-xs">
        <span className={cn("inline-flex items-center gap-xxs rounded-xs px-xs py-xxs text-micro font-semibold", look.badge)}>
          <Icon aria-hidden="true" className="size-(--size-icon-sm)" />
          {t(highlightLabelKey(segment.tone))}
        </span>
      </div>
      <div className="min-w-0 whitespace-pre-wrap break-keep text-body leading-(--reading-leading) text-foreground">
        {segment.lines.join("\n")}
      </div>
    </div>
  );
}

/**
 * Renders text or line arrays with automatic folding for 5+ line raw logs and
 * prominent highlighting for decisions, errors, and approval prompts.
 */
export function SmartLogView({
  text,
  lines,
  threshold = DEFAULT_FOLD_THRESHOLD,
  className,
}: {
  text?: string;
  lines?: readonly string[];
  threshold?: number;
  className?: string;
}) {
  const segments = useMemo(
    () => (lines ? foldLogLines(lines, threshold) : foldLogText(text ?? "", threshold)),
    [lines, text, threshold],
  );
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggle = (id: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  return (
    <div className={cn("flex min-w-0 flex-col gap-xs", className)} data-smart-log-view="true">
      {segments.map((segment) => {
        if (segment.kind === "folded") {
          return (
            <FoldedAccordion
              key={segment.id}
              segment={segment}
              open={expanded.has(segment.id)}
              onToggle={() => toggle(segment.id)}
            />
          );
        }
        if (segment.kind === "highlight") {
          return <HighlightBlock key={segment.id} segment={segment} />;
        }
        return (
          <pre
            key={segment.id}
            className="m-none overflow-x-auto whitespace-pre-wrap px-xs font-mono text-caption leading-(--code-leading) text-subtle-foreground"
            data-log-plain="true"
          >
            {segment.lines.join("\n")}
          </pre>
        );
      })}
    </div>
  );
}

/** Trailing throttle interval for terminal Smart Fold refreshes (4 Hz max). */
const FOLD_REFRESH_THROTTLE_MS = 250;

/**
 * Lightweight Smart Fold overlay mounted over a live xterm.js pane only while
 * enabled. Subscribes to `afterFrame` with a 250ms throttle and reads at most
 * `MAX_SCAN_LINES` from xterm's active buffer, adding zero overhead when closed.
 */
export function TerminalSmartLogOverlay({ paneId, onClose }: { paneId: string; onClose: () => void }) {
  const { t } = useInterfaceTranslation();
  const [lines, setLines] = useState<string[]>(() => readTerminalLines(paneId, MAX_SCAN_LINES));
  const timer = useRef<number | null>(null);
  const dirty = useRef(false);

  useEffect(() => {
    const refresh = () => {
      const next = readTerminalLines(paneId, MAX_SCAN_LINES);
      setLines((prev) => (prev.length === next.length && prev.every((line, index) => line === next[index]) ? prev : next));
    };
    refresh();
    const stop = subscribeTerminalOutput(paneId, () => {
      if (timer.current !== null) {
        dirty.current = true;
        return;
      }
      refresh();
      timer.current = window.setTimeout(() => {
        timer.current = null;
        if (dirty.current) {
          dirty.current = false;
          refresh();
        }
      }, FOLD_REFRESH_THROTTLE_MS);
    });
    return () => {
      stop();
      if (timer.current !== null) {
        window.clearTimeout(timer.current);
        timer.current = null;
      }
    };
  }, [paneId]);

  const segments = useMemo(() => foldLogLines(lines, DEFAULT_FOLD_THRESHOLD), [lines]);
  const stats = useMemo(() => summarizeFoldSegments(segments), [segments]);

  return (
    <div
      className="absolute inset-0 z-10 flex min-h-0 min-w-0 flex-col bg-background text-foreground"
      data-terminal-smart-fold={paneId}
    >
      <div className="flex shrink-0 items-center justify-between gap-sm border-b border-border bg-card px-sm py-xs text-caption">
        <div className="flex min-w-0 flex-wrap items-center gap-xs">
          <LayersIcon aria-hidden="true" className="size-(--size-icon-sm) shrink-0 text-muted-foreground" />
          <span className="font-medium text-foreground">{t("panes.logFold.title")}</span>
          {stats.foldedBlocks > 0 ? (
            <span className="rounded-xs bg-secondary px-xs py-xxs text-micro text-muted-foreground" data-smart-fold-summary="folded">
              {t("panes.logFold.foldedSummary", { blocks: stats.foldedBlocks, lines: stats.foldedLines })}
            </span>
          ) : null}
          {stats.decisions > 0 ? (
            <span className="rounded-xs bg-primary/20 px-xs py-xxs text-micro font-medium text-foreground" data-smart-fold-summary="decisions">
              {t("panes.logFold.highlight.decision")} {stats.decisions}
            </span>
          ) : null}
          {stats.approvals > 0 ? (
            <span className="rounded-xs bg-warning/20 px-xs py-xxs text-micro font-medium text-warning" data-smart-fold-summary="approvals">
              {t("panes.logFold.highlight.approval")} {stats.approvals}
            </span>
          ) : null}
          {stats.errors > 0 ? (
            <span className="rounded-xs bg-destructive/20 px-xs py-xxs text-micro font-medium text-destructive" data-smart-fold-summary="errors">
              {t("panes.logFold.highlight.error")} {stats.errors}
            </span>
          ) : null}
        </div>
        <Button variant="secondary" size="sm" onClick={onClose} data-smart-fold-close="true">
          <SquareTerminalIcon aria-hidden="true" />
          {t("panes.logFold.showRawTerminal")}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-sm">
        {lines.length === 0 ? (
          <p className="text-caption text-muted-foreground" data-smart-fold-empty="true">{t("panes.logFold.empty")}</p>
        ) : (
          <SmartLogView lines={lines} />
        )}
      </div>
    </div>
  );
}
