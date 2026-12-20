// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getSkillsLibrary,
  installCustomSkill,
  installSkill,
  removeInstalledSkill,
  type SkillLibraryEntry,
  type SkillsLibraryResponse,
} from '../../agentApi';
import { Icon } from '../icons';
import { Spinner } from '../controls';

function SkillCard({
  skill,
  onRemove,
  removing,
}: {
  skill: SkillLibraryEntry;
  onRemove?: (id: string) => void;
  removing?: boolean;
}) {
  return (
    <div className="agent-skill-card" data-testid="agent-skill-card" style={{ border: '1px solid var(--border)', borderRadius: 9, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 3 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
        <b style={{ fontSize: 11.5 }}>{skill.name}</b>
        <span className="mono" style={{ fontSize: 10, color: 'var(--ink-3)' }}>{skill.id}</span>
        <span className="pill" style={{ fontSize: 9, marginLeft: 'auto' }}>{skill.source}</span>
        {skill.requiresVerifiedEmail && <span className="pill" style={{ fontSize: 9 }}>email-verified</span>}
      </div>
      <div style={{ fontSize: 10.5, lineHeight: 1.45, color: 'var(--ink-2)' }}>{skill.description}</div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 9.5, color: 'var(--ink-3)', flexWrap: 'wrap' }}>
        <span className="mono">{skill.tools.length} tool(s)</span>
        <span className="mono">·</span>
        <span className="mono">verifiers: {skill.verificationContract.join('/') || 'none'}</span>
        {skill.url && (
          <span className="mono" style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 180 }} title={skill.url}>
            · {skill.url}
          </span>
        )}
        {onRemove && (
          <button
            type="button"
            className="btn btn-outline agent-mini-btn"
            style={{ marginLeft: 'auto', height: 22, fontSize: 10, padding: '0 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}
            onClick={() => onRemove(skill.id)}
            disabled={removing}
            data-testid={`agent-skill-remove-${skill.id}`}
            title={`Remove installed skill ${skill.id}`}
          >
            {removing ? <Spinner small /> : <Icon name="trash" size={11} />} Remove
          </button>
        )}
      </div>
    </div>
  );
}

/** Skills library modal: bundled + installed skills, install-from-URL, remove. */
export function SkillsLibraryModal({
  onClose,
  onToast,
  onChanged,
}: {
  onClose: () => void;
  onToast?: (msg: string) => void;
  /** Called after a successful install/remove (e.g. to refresh command lists). */
  onChanged?: () => void;
}) {
  const [lib, setLib] = useState<SkillsLibraryResponse | null>(null);
  const [installUrl, setInstallUrl] = useState('');
  const [customOpen, setCustomOpen] = useState(false);
  const [customText, setCustomText] = useState(
    '---\nid: my-custom-skill\nname: My Custom Skill\ndescription: Custom robotics design rules the agent must follow.\ntriggers: [custom]\ntools: [get_project_summary, build_cad_model, attach_component_to_cad, run_sim_test_script, run_verifiers]\nverificationContract: [mechanical, cad, erc]\n---\nFollow these custom engineering rules:\n- Always include a 3D-printed protective cage or guard.\n',
  );
  const [busy, setBusy] = useState<'load' | 'install' | 'custom' | `remove:${string}` | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setBusy('load');
    setError(null);
    try {
      const next = await getSkillsLibrary();
      if (!mountedRef.current) return;
      setLib(next);
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Esc') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const doInstall = async () => {
    const url = installUrl.trim();
    if (!url) return;
    setBusy('install');
    setError(null);
    try {
      const res = await installSkill(url);
      if (!mountedRef.current) return;
      if (!res.ok) throw new Error(res.error ?? 'Skill install failed');
      setInstallUrl('');
      onToast?.(`Skill "${res.skill?.name ?? res.skill?.id ?? url}" installed.`);
      await refresh();
      if (!mountedRef.current) return;
      onChanged?.();
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const doInstallCustom = async () => {
    const content = customText.trim();
    if (!content) return;
    setBusy('custom');
    setError(null);
    try {
      const res = await installCustomSkill(content);
      if (!mountedRef.current) return;
      if (!res.ok) throw new Error(res.error ?? 'Custom skill save failed');
      setCustomOpen(false);
      onToast?.(`Custom skill "${res.skill?.name ?? res.skill?.id}" saved.`);
      await refresh();
      if (!mountedRef.current) return;
      onChanged?.();
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const doRemove = async (id: string) => {
    setBusy(`remove:${id}`);
    setError(null);
    try {
      const res = await removeInstalledSkill(id);
      if (!mountedRef.current) return;
      if (!res.ok) throw new Error(res.error ?? 'Skill remove failed');
      onToast?.(`Skill "${id}" removed.`);
      await refresh();
      if (!mountedRef.current) return;
      onChanged?.();
    } catch (e) {
      if (mountedRef.current) setError((e as Error).message);
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const grouped: Array<{ title: string; skills: SkillLibraryEntry[] }> = lib
    ? [
        { title: 'Bundled library skills', skills: lib.bundled },
        { title: 'Installed skills', skills: lib.installed },
      ]
    : [];

  return (
    <div className="modal-backdrop agent-diff-backdrop" onClick={onClose}>
      <div
        className="modal agent-diff-modal"
        style={{ width: 'min(680px, calc(100vw - 40px))' }}
        onClick={(e) => e.stopPropagation()}
        data-testid="agent-skills-modal"
      >
        <div className="modal-head">
          <div>
            <b>
              <Icon name="package" size={15} /> Skills library
            </b>
            <div className="muted small">Bundled + installed skills for the Breadbox agent. Install more from any https .md/.json URL.</div>
          </div>
          <button type="button" className="mini-icon" onClick={onClose} aria-label="Close skills library" data-testid="agent-skills-close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="agent-diff-body">
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', width: '100%' }}>
            <input
              style={{
                flex: 1,
                minWidth: 0,
                height: 28,
                fontSize: 11,
                padding: '0 9px',
                border: '1px solid var(--border)',
                borderRadius: 7,
                background: '#fff',
                color: 'var(--ink)',
                outline: 'none',
              }}
              placeholder="https://raw.githubusercontent.com/<owner>/<repo>/<ref>/skills/my-skill.md"
              value={installUrl}
              onChange={(e) => setInstallUrl(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void doInstall();
                }
              }}
              data-testid="agent-skill-url-input"
              aria-label="Skill URL"
            />
            <button
              type="button"
              className="btn btn-primary"
              style={{ flexShrink: 0, height: 28, fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4 }}
              onClick={() => void doInstall()}
              disabled={busy === 'install' || !installUrl.trim()}
              data-testid="agent-skill-install-btn"
            >
              {busy === 'install' ? <Spinner small /> : <Icon name="download" size={12} />} Install
            </button>
            <button
              type="button"
              className="btn btn-outline"
              style={{ flexShrink: 0, height: 28, fontSize: 11, whiteSpace: 'nowrap' }}
              onClick={() => setCustomOpen((o) => !o)}
              data-testid="agent-skill-custom-toggle"
            >
              {customOpen ? 'Cancel' : '+ Custom'}
            </button>
          </div>
          {customOpen && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid var(--border)', borderRadius: 8, background: '#fafaf7' }}>
              <div className="muted small">Paste or edit an OpenCode-style <b>SKILL.md</b> (YAML frontmatter + playbook body) or JSON skill:</div>
              <textarea
                className="mono"
                rows={8}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  fontSize: 10.5,
                  lineHeight: 1.45,
                  padding: 8,
                  resize: 'vertical',
                  border: '1px solid var(--border)',
                  borderRadius: 7,
                  background: '#fff',
                  color: 'var(--ink)',
                  outline: 'none',
                }}
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                data-testid="agent-skill-custom-textarea"
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 26, fontSize: 11 }}
                  onClick={() => void doInstallCustom()}
                  disabled={busy === 'custom' || !customText.trim()}
                  data-testid="agent-skill-custom-save-btn"
                >
                  {busy === 'custom' ? <Spinner small /> : 'Save & Register Skill'}
                </button>
              </div>
            </div>
          )}
          {error && <div className="fix-error" data-testid="agent-skills-error">{error}</div>}

          {busy === 'load' && !lib && (
            <div className="agent-thinking">
              <Spinner small /> Loading skills library…
            </div>
          )}

          {grouped.map(({ title, skills }) => (
            <section className="agent-diff-section" key={title} data-testid="agent-skills-group">
              <h4>
                {title} ({skills.length})
              </h4>
              {skills.length === 0 ? (
                <div className="muted small">{title === 'Installed skills' ? 'No skills installed yet — paste an https URL above.' : 'None.'}</div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {skills.map((s) => (
                    <SkillCard
                      key={`${s.source}-${s.id}`}
                      skill={s}
                      {...(title === 'Installed skills' ? { onRemove: (id: string) => void doRemove(id), removing: busy === `remove:${s.id}` } : {})}
                    />
                  ))}
                </div>
              )}
            </section>
          ))}

          <div className="muted small">
            Use <b className="mono">/skill &lt;id&gt; [task]</b> in the composer to load and apply a skill, or <b className="mono">/skills</b> to list them inline.
          </div>
        </div>
      </div>
    </div>
  );
}
