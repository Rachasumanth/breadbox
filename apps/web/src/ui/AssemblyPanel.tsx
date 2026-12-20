import { useEffect, useId, useMemo, useRef, type CSSProperties } from 'react';
import {
  createDefaultAssemblyState,
  evaluateAssemblyPlayback,
  type AssemblyState,
  type AssemblyStep,
  type CutawayAxis,
  type ExplodeMode,
} from '../design/explodedView';
import { IconButton, Segmented, Toggle } from './controls';
import { Icon } from './icons';

export interface AssemblyPanelProps {
  state: AssemblyState;
  onChange: (next: AssemblyState) => void;
  steps?: AssemblyStep[];
  onClose?: () => void;
  className?: string;
  disabled?: boolean;
}

const EXPLODE_MODES: Array<{ value: ExplodeMode; label: string; title: string }> = [
  { value: 'layered', label: 'Layered', title: 'Separate subsystem strata on Z with gentle XY fan-out' },
  { value: 'axial', label: 'Axial', title: 'Pure vertical stack separation along Z' },
  { value: 'radial', label: 'Radial', title: 'Push every part outward from the assembly centroid' },
];

const CUTAWAY_AXES: Array<{ value: CutawayAxis; label: string; title: string }> = [
  { value: 'x', label: 'X', title: 'Slice perpendicular to the X axis' },
  { value: 'y', label: 'Y', title: 'Slice perpendicular to the Y axis' },
  { value: 'z', label: 'Z', title: 'Slice perpendicular to the Z axis' },
];

const SPEED_OPTIONS = [0.5, 1, 2] as const;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function clampStepIdx(idx: number, len: number): number {
  if (len <= 0 || !Number.isFinite(idx)) return 0;
  return Math.min(len - 1, Math.max(0, Math.round(idx)));
}

const S = {
  panel: {
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    width: 288,
    maxWidth: '100%',
    padding: 12,
    background: 'var(--panel)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius)',
    boxShadow: 'var(--shadow-card)',
    color: 'var(--ink)',
    fontFamily: 'var(--sans)',
  } satisfies CSSProperties,
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  } satisfies CSSProperties,
  titleRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    fontWeight: 600,
    fontSize: 13,
    letterSpacing: '-0.01em',
  } satisfies CSSProperties,
  headerActions: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  } satisfies CSSProperties,
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
    padding: 10,
    background: 'var(--panel-2)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-sm)',
  } satisfies CSSProperties,
  sectionHead: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  } satisfies CSSProperties,
  sectionTitle: {
    fontSize: 10,
    fontWeight: 600,
    textTransform: 'uppercase',
    letterSpacing: '0.08em',
    color: 'var(--ink-3)',
  } satisfies CSSProperties,
  readout: {
    fontFamily: 'var(--mono)',
    fontVariantNumeric: 'tabular-nums',
    fontSize: 11,
    fontWeight: 600,
    padding: '2px 6px',
    borderRadius: 5,
    background: 'var(--well)',
    border: '1px solid var(--border)',
    color: 'var(--ink)',
  } satisfies CSSProperties,
  sliderRow: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
  } satisfies CSSProperties,
  sliderLabelRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: 11,
    color: 'var(--ink-2)',
  } satisfies CSSProperties,
  range: {
    width: '100%',
    accentColor: 'var(--orange)',
    cursor: 'pointer',
    margin: 0,
  } satisfies CSSProperties,
  controlsRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  } satisfies CSSProperties,
  stepBox: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    padding: '8px 9px',
    background: 'var(--panel)',
    border: '1px solid var(--border)',
    borderRadius: 7,
  } satisfies CSSProperties,
  stepTitleRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    fontSize: 12,
    fontWeight: 600,
    color: 'var(--ink)',
  } satisfies CSSProperties,
  stepBadge: {
    fontFamily: 'var(--mono)',
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--orange-dark)',
    background: 'var(--orange-soft)',
    border: '1px solid var(--orange-border)',
    borderRadius: 999,
    padding: '1px 6px',
    whiteSpace: 'nowrap',
  } satisfies CSSProperties,
  stepInstruction: {
    fontSize: 11,
    lineHeight: 1.4,
    color: 'var(--ink-2)',
    margin: 0,
  } satisfies CSSProperties,
  progressTrack: {
    height: 4,
    borderRadius: 999,
    background: 'var(--well)',
    overflow: 'hidden',
  } satisfies CSSProperties,
  speedGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    marginLeft: 'auto',
    background: 'var(--well)',
    border: '1px solid var(--border)',
    borderRadius: 6,
    padding: 2,
  } satisfies CSSProperties,
  dotRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
  } satisfies CSSProperties,
  emptyNote: {
    fontSize: 11,
    color: 'var(--ink-3)',
    padding: '4px 0',
    margin: 0,
  } satisfies CSSProperties,
};

export function AssemblyPanel({
  state,
  onChange,
  steps = [],
  onClose,
  className = '',
  disabled = false,
}: AssemblyPanelProps) {
  const explodeSliderId = useId();
  const cutawaySliderId = useId();
  const cutawayToggleId = useId();

  const stateRef = useRef(state);
  const onChangeRef = useRef(onChange);
  const stepsRef = useRef(steps);

  stateRef.current = state;
  onChangeRef.current = onChange;
  stepsRef.current = steps;

  const explodePct = Math.round(clamp01(state.explodeFactor) * 100);
  const cutawayPct = Math.round(clamp01(state.cutaway.position) * 100);
  const stepCount = steps.length;
  const activeIdx = clampStepIdx(state.activeStepIndex, stepCount);
  const activeStep = stepCount > 0 ? steps[activeIdx] : undefined;

  const playbackFrame = useMemo(
    () => evaluateAssemblyPlayback(steps, activeIdx, state.stepProgress),
    [steps, activeIdx, state.stepProgress],
  );

  // Drive animated assembly playback with a leak-free requestAnimationFrame loop.
  useEffect(() => {
    if (!state.playing || stepCount === 0 || disabled) return;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let lastTs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (ts: number) => {
      if (cancelled) return;
      const now = Number.isFinite(ts) ? ts : Date.now();
      const dt = Math.min(250, Math.max(0, now - lastTs));
      lastTs = now;

      const cur = stateRef.current;
      const list = stepsRef.current;
      if (!cur.playing || list.length === 0) return;

      const idx = clampStepIdx(cur.activeStepIndex, list.length);
      const step = list[idx];
      const speed = Number.isFinite(cur.playbackSpeed) && cur.playbackSpeed > 0 ? cur.playbackSpeed : 1;
      const durationMs = Math.max(100, Number.isFinite(step.durationMs) ? step.durationMs : 1400);
      const nextProgress = clamp01(cur.stepProgress) + (dt * speed) / durationMs;

      if (nextProgress >= 1) {
        if (idx + 1 < list.length) {
          const nextIdx = idx + 1;
          const frame = evaluateAssemblyPlayback(list, nextIdx, 0);
          onChangeRef.current({
            ...cur,
            activeStepIndex: nextIdx,
            stepProgress: 0,
            explodeFactor: frame.explodeFactor,
          });
        } else {
          const frame = evaluateAssemblyPlayback(list, idx, 1);
          onChangeRef.current({
            ...cur,
            activeStepIndex: idx,
            stepProgress: 1,
            explodeFactor: frame.explodeFactor,
            playing: false,
          });
          return;
        }
      } else {
        const frame = evaluateAssemblyPlayback(list, idx, nextProgress);
        onChangeRef.current({
          ...cur,
          activeStepIndex: idx,
          stepProgress: nextProgress,
          explodeFactor: frame.explodeFactor,
        });
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [state.playing, stepCount, disabled]);

  const handleExplodeChange = (pct: number) => {
    const factor = clamp01(pct / 100);
    onChange({ ...state, explodeFactor: factor, playing: false });
  };

  const handleModeChange = (mode: ExplodeMode) => {
    onChange({ ...state, mode });
  };

  const handleCutawayPatch = (patch: Partial<AssemblyState['cutaway']>) => {
    onChange({
      ...state,
      cutaway: { ...state.cutaway, ...patch },
    });
  };

  const jumpToStep = (nextIdx: number) => {
    if (stepCount === 0) return;
    const clamped = clampStepIdx(nextIdx, stepCount);
    const frame = evaluateAssemblyPlayback(steps, clamped, 1);
    onChange({
      ...state,
      activeStepIndex: clamped,
      stepProgress: 1,
      explodeFactor: frame.explodeFactor,
      playing: false,
    });
  };

  const handleTogglePlay = () => {
    if (stepCount === 0 || disabled) return;
    if (state.playing) {
      onChange({ ...state, playing: false });
      return;
    }
    const atEnd = activeIdx >= stepCount - 1 && state.stepProgress >= 1;
    if (atEnd) {
      const frame = evaluateAssemblyPlayback(steps, 0, 0);
      onChange({
        ...state,
        activeStepIndex: 0,
        stepProgress: 0,
        explodeFactor: frame.explodeFactor,
        playing: true,
      });
    } else {
      onChange({ ...state, playing: true });
    }
  };

  const handleReset = () => {
    const defaults = createDefaultAssemblyState();
    onChange({
      ...defaults,
      activeStepIndex: 0,
      stepProgress: 1,
      playing: false,
    });
  };

  return (
    <section
      className={`assembly-panel ${className}`.trim()}
      style={S.panel}
      role="region"
      aria-label="Assembly and exploded view controls"
    >
      <header style={S.header}>
        <div style={S.titleRow}>
          <Icon name="layers" size={15} />
          <span>Assembly</span>
        </div>
        <div style={S.headerActions}>
          <button
            type="button"
            className="btn btn-ghost btn-xs"
            onClick={handleReset}
            disabled={disabled}
            aria-label="Reset assembly view"
            title="Reset explode, cutaway, and playback"
            style={{ gap: 4 }}
          >
            <Icon name="reset" size={12} />
            <span>Reset</span>
          </button>
          {onClose ? <IconButton icon="x" label="Close assembly panel" size={14} onClick={onClose} /> : null}
        </div>
      </header>

      {/* Exploded view */}
      <div style={S.card}>
        <div style={S.sectionHead}>
          <span style={S.sectionTitle}>Exploded View</span>
          <span style={S.readout} aria-live="polite">
            {explodePct}%
          </span>
        </div>

        <div style={S.sliderRow}>
          <label htmlFor={explodeSliderId} style={S.sliderLabelRow}>
            <span>Separation</span>
            <span className="mono">{(explodePct / 100).toFixed(2)}×</span>
          </label>
          <input
            id={explodeSliderId}
            type="range"
            min={0}
            max={100}
            step={1}
            value={explodePct}
            disabled={disabled}
            onChange={(e) => handleExplodeChange(Number(e.target.value))}
            aria-label="Explode factor percentage"
            aria-valuetext={`${explodePct}%`}
            style={S.range}
          />
        </div>

        <Segmented<ExplodeMode>
          options={EXPLODE_MODES}
          value={state.mode}
          onChange={handleModeChange}
          size="sm"
          ariaLabel="Explode mode"
        />
      </div>

      {/* Cutaway plane */}
      <div style={S.card}>
        <div style={S.sectionHead}>
          <span style={S.sectionTitle}>Cutaway Plane</span>
          <Toggle
            id={cutawayToggleId}
            checked={state.cutaway.enabled}
            onChange={(enabled) => handleCutawayPatch({ enabled })}
            disabled={disabled}
            label={state.cutaway.enabled ? 'On' : 'Off'}
          />
        </div>

        <div style={S.controlsRow}>
          <div
            style={{
              flex: 1,
              opacity: disabled || !state.cutaway.enabled ? 0.45 : 1,
              pointerEvents: disabled || !state.cutaway.enabled ? 'none' : 'auto',
            }}
            aria-disabled={disabled || !state.cutaway.enabled}
          >
            <Segmented<CutawayAxis>
              options={CUTAWAY_AXES}
              value={state.cutaway.axis}
              onChange={(axis) => {
                if (disabled || !state.cutaway.enabled) return;
                handleCutawayPatch({ axis });
              }}
              size="sm"
              ariaLabel="Cutaway axis"
            />
          </div>
          <button
            type="button"
            className={`btn btn-xs ${state.cutaway.flipped ? 'btn-primary' : 'btn-outline'}`}
            onClick={() => handleCutawayPatch({ flipped: !state.cutaway.flipped })}
            disabled={disabled || !state.cutaway.enabled}
            aria-pressed={state.cutaway.flipped}
            aria-label="Flip cutaway direction"
            title="Flip which half of the model is clipped"
            style={{ whiteSpace: 'nowrap', height: 26 }}
          >
            Flip
          </button>
        </div>

        <div style={S.sliderRow}>
          <label htmlFor={cutawaySliderId} style={S.sliderLabelRow}>
            <span>Section position ({state.cutaway.axis.toUpperCase()})</span>
            <span className="mono">{cutawayPct}%</span>
          </label>
          <input
            id={cutawaySliderId}
            type="range"
            min={0}
            max={100}
            step={1}
            value={cutawayPct}
            disabled={disabled || !state.cutaway.enabled}
            onChange={(e) => handleCutawayPatch({ position: clamp01(Number(e.target.value) / 100) })}
            aria-label="Cutaway plane position percentage"
            aria-valuetext={`${cutawayPct}% along ${state.cutaway.axis.toUpperCase()}`}
            style={{ ...S.range, opacity: state.cutaway.enabled ? 1 : 0.45 }}
          />
        </div>
      </div>

      {/* Animated assembly sequence */}
      <div style={S.card}>
        <div style={S.sectionHead}>
          <span style={S.sectionTitle}>Assembly Sequence</span>
          {stepCount > 0 ? (
            <span style={S.stepBadge}>
              Step {activeIdx + 1}/{stepCount}
            </span>
          ) : null}
        </div>

        {stepCount === 0 ? (
          <p style={S.emptyNote}>Add components or CAD parts to generate assembly steps.</p>
        ) : (
          <>
            <div style={S.controlsRow}>
              <IconButton
                icon="chevronLeft"
                label="Previous assembly step"
                size={14}
                disabled={disabled || activeIdx <= 0}
                onClick={() => jumpToStep(activeIdx - 1)}
              />
              <button
                type="button"
                className={`btn btn-xs ${state.playing ? 'btn-outline' : 'btn-primary'}`}
                onClick={handleTogglePlay}
                disabled={disabled}
                aria-label={state.playing ? 'Pause assembly animation' : 'Play assembly animation'}
                style={{ minWidth: 74, gap: 5 }}
              >
                <Icon name={state.playing ? 'pause' : 'play'} size={12} />
                <span>{state.playing ? 'Pause' : activeIdx >= stepCount - 1 && state.stepProgress >= 1 ? 'Replay' : 'Play'}</span>
              </button>
              <IconButton
                icon="chevronRight"
                label="Next assembly step"
                size={14}
                disabled={disabled || activeIdx >= stepCount - 1}
                onClick={() => jumpToStep(activeIdx + 1)}
              />

              <div style={S.speedGroup} role="group" aria-label="Playback speed">
                {SPEED_OPTIONS.map((spd) => {
                  const active = Math.abs(state.playbackSpeed - spd) < 0.01;
                  return (
                    <button
                      key={spd}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => onChange({ ...state, playbackSpeed: spd })}
                      style={{
                        fontFamily: 'var(--mono)',
                        fontSize: 10,
                        fontWeight: active ? 700 : 500,
                        padding: '2px 5px',
                        borderRadius: 4,
                        background: active ? 'var(--panel)' : 'transparent',
                        color: active ? 'var(--ink)' : 'var(--ink-3)',
                        boxShadow: active ? '0 1px 2px rgba(26,26,26,0.08)' : 'none',
                      }}
                    >
                      {spd}×
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={S.dotRow} role="tablist" aria-label="Jump to assembly step">
              {steps.map((s) => {
                const isCurrent = s.index === activeIdx;
                const isPast = s.index < activeIdx;
                return (
                  <button
                    key={`${s.stage}-${s.index}`}
                    type="button"
                    role="tab"
                    aria-selected={isCurrent}
                    aria-label={`Step ${s.index + 1}: ${s.title}`}
                    title={`${s.index + 1}. ${s.title}`}
                    disabled={disabled}
                    onClick={() => jumpToStep(s.index)}
                    style={{
                      flex: 1,
                      height: 6,
                      borderRadius: 999,
                      background: isCurrent
                        ? 'var(--orange)'
                        : isPast
                          ? 'var(--orange-border)'
                          : 'var(--border)',
                      transition: 'background 140ms ease',
                    }}
                  />
                );
              })}
            </div>

            <div style={S.stepBox} aria-live="polite">
              <div style={S.stepTitleRow}>
                <span>{activeStep?.title}</span>
                <span className="mono muted" style={{ fontSize: 10 }}>
                  {Math.round(playbackFrame.overallProgress * 100)}%
                </span>
              </div>
              <p style={S.stepInstruction}>{activeStep?.instruction}</p>
              <div
                style={S.progressTrack}
                role="progressbar"
                aria-label="Overall assembly progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(playbackFrame.overallProgress * 100)}
              >
                <div
                  style={{
                    height: '100%',
                    width: `${Math.round(playbackFrame.overallProgress * 100)}%`,
                    background: 'var(--orange)',
                    borderRadius: 999,
                  }}
                />
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
