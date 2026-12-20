import { useRef, useState } from 'react';
import type { Part } from '../types';
import { Icon, type IconName } from './icons';
import { PartThumb, TemplateArt, type TemplateArtKind } from './glyphs';
import { Spinner } from './controls';
import { useIsMobile } from './hooks';
import { categoryIcon, categoryLabel, matchesCategory, partSpec, shortPartName, timeAgo } from './helpers';
import { startVoiceInput } from './voice';

export interface RecentProject {
  id: string;
  name: string;
  updatedAt: string;
  components: number;
  errors?: number;
  warnings?: number;
}

interface StarterCard {
  id: string;
  name: string;
  mobileName?: string;
  summary: string;
  art: TemplateArtKind;
  badge?: string;
  badgeTone?: 'amber' | 'teal' | 'orange' | 'blue';
  testTime?: string;
  meta?: string;
  kind: 'template' | 'ai' | 'blank';
  templateId?: string;
  aiPrompt?: string;
  projectName?: string;
  brokenDemo?: boolean;
}

const QUICK_STARTERS: StarterCard[] = [
  {
    id: 'light-traffic-system',
    name: 'Light-Detected Traffic System',
    mobileName: 'Traffic Light System',
    summary: 'Drag Day/Night light slider to switch traffic cycles & caution blink',
    art: 'traffic',
    badge: 'Light Sensor',
    badgeTone: 'amber',
    testTime: '~30s test',
    kind: 'template',
    templateId: 'tpl-light-traffic-system',
    projectName: 'traffic_light_v1',
  },
  {
    id: 'robot-dog',
    name: 'Robot Dog (Quadruped)',
    mobileName: 'Robot Dog',
    summary: 'Watch 8-servo diagonal trot & ultrasonic obstacle reaction live',
    art: 'dog',
    badge: '8 Servos',
    badgeTone: 'teal',
    testTime: '~45s test',
    kind: 'template',
    templateId: 'tpl-robot-dog',
    projectName: 'robot_dog_v1',
  },
  {
    id: 'rl-robot-spider',
    name: 'RL-Trained Robot Spider',
    mobileName: 'RL Robot Spider',
    summary: 'Run bundled PPO ONNX policy live or switch to firmware mode',
    art: 'spider',
    badge: 'RL Policy',
    badgeTone: 'orange',
    testTime: '~30s test',
    kind: 'template',
    templateId: 'tpl-rl-robot-spider',
    projectName: 'rl_spider_v1',
  },
  {
    id: 'smart-dustbin',
    name: 'Smart Dustbin',
    mobileName: 'Smart Dustbin',
    summary: 'Lower distance below 25 cm to swing the hinged lid open',
    art: 'dustbin',
    badge: 'Ultrasonic',
    badgeTone: 'blue',
    testTime: '~20s test',
    kind: 'template',
    templateId: 'tpl-smart-dustbin',
    projectName: 'smart_dustbin_v1',
  },
];

const MORE_STARTERS: StarterCard[] = [
  {
    id: 'rover',
    name: 'Obstacle Rover',
    summary: 'Brownout demo',
    art: 'rover',
    meta: 'Demo',
    kind: 'template',
    templateId: 'tpl-obstacle-rover',
    projectName: 'rover_v1',
    brokenDemo: true,
  },
  {
    id: 'plant',
    name: 'Plant Waterer',
    summary: 'Soil & pump',
    art: 'plant',
    meta: 'Beginner',
    kind: 'template',
    templateId: 'tpl-plant-waterer',
    projectName: 'plant_waterer_v1',
  },
  {
    id: 'biped',
    name: 'Biped (AI)',
    summary: '4× servo prompt',
    art: 'biped',
    meta: 'AI build',
    kind: 'ai',
    projectName: 'biped_v1',
    aiPrompt:
      'Build a bipedal walking robot: add an Arduino Uno, four SG90 micro servos, a 2S 18650 battery pack, a 470uF capacitor and a breadboard. Wire the servo signals to PWM-capable pins and power them from a dedicated 5V rail. Write firmware that makes the robot walk forward with a simple alternating gait.',
  },
  {
    id: 'blank',
    name: 'Blank Canvas',
    summary: 'From scratch',
    art: 'blank',
    meta: 'Empty',
    kind: 'blank',
  },
];

export function Welcome({
  health: _health,
  catalog,
  projects,
  busy,
  onOpenTemplate,
  onOpenBlank,
  onOpenAiBuild,
  onOpenProject,
  onImportProject,
  onOpenClassroom,
  onStartWithPart,
  onOpenRecent,
  onToast,
}: {
  health: any;
  catalog: Part[];
  projects: RecentProject[];
  busy: string | null;
  onOpenTemplate: (templateId: string, opts?: { brokenDemo?: boolean; projectName?: string }) => void;
  onOpenBlank: () => void;
  onOpenAiBuild: (prompt: string, projectName?: string) => void;
  onOpenProject: (id: string) => void;
  onImportProject: (file: File) => void;
  onOpenClassroom: () => void;
  onStartWithPart: (partId: string) => void;
  onOpenRecent: (id: string, openExport?: boolean) => void;
  onToast: (msg: string) => void;
}) {
  const isMobile = useIsMobile();
  const [prompt, setPrompt] = useState('');
  const [search, setSearch] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [railCategory, setRailCategory] = useState('all');
  const importRef = useRef<HTMLInputElement>(null);
  const promptRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const openCard = (c: StarterCard) => {
    if (busy) return;
    if (c.kind === 'blank') onOpenBlank();
    else if (c.kind === 'template' && c.templateId) onOpenTemplate(c.templateId, { brokenDemo: c.brokenDemo, projectName: c.projectName });
    else if (c.kind === 'ai' && c.aiPrompt) onOpenAiBuild(c.aiPrompt, c.projectName);
  };

  const submitPrompt = () => {
    if (busy) return;
    const p = prompt.trim();
    if (!p) {
      onToast('Describe the robot you want to build, or pick a starter template below.');
      promptRef.current?.focus();
      return;
    }
    onOpenAiBuild(p);
  };

  const handleImportFile = (file: File) => {
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      onToast('Only Breadbox .json project files can be imported here. Attach STL files from the CAD panel inside a project.');
      return;
    }
    onImportProject(file);
  };

  const filteredRail = catalog.filter(
    (p) => matchesCategory(p, railCategory) && (!search.trim() || `${p.name} ${p.category} ${p.id}`.toLowerCase().includes(search.trim().toLowerCase())),
  );

  if (isMobile) {
    return (
      <div className="m-welcome">
        <header className="mw-header">
          <div className="mw-brand">
            <Icon name="logo" size={22} />
            <span>BREADBOX</span>
          </div>
          <div className="mw-header-right">
            <button type="button" className="mw-link" onClick={() => onOpenClassroom()}>
              My Projects
            </button>
            <button type="button" className="mini-icon" onClick={() => onOpenClassroom()} aria-label="Classroom notifications">
              <Icon name="bell" size={18} />
            </button>
            <button type="button" className="mini-icon" onClick={() => onOpenClassroom()} aria-label="Classroom profile">
              <Icon name="user" size={18} />
            </button>
          </div>
        </header>
        <div className="mw-scroll">
          <div className="mw-banner">Welcome to Breadbox — Design, wire, and simulate robotics on the go.</div>
          <h2 className="mw-h2">Start a New Robot</h2>
          <div className="mw-prompt">
            <label htmlFor="mw-ai-prompt">What kind of robot do you want to build?</label>
            <textarea
              id="mw-ai-prompt"
              ref={promptRef}
              placeholder="Describe what you want to build (e.g., An ESP32 obstacle-avoiding rover with ultrasonic sensor)…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <div className="mw-prompt-actions">
              <button type="button" className="btn btn-outline btn-sm" onClick={() => startVoiceInput((t) => setPrompt((p) => (p ? p + ' ' + t : t)), onToast)}>
                <Icon name="mic" size={14} /> Voice
              </button>
              <button type="button" className="btn btn-outline btn-sm" onClick={() => importRef.current?.click()}>
                <Icon name="paperclip" size={14} /> Import JSON
              </button>
              <button type="button" className="btn btn-primary btn-sm mw-build-btn" onClick={submitPrompt} disabled={!!busy}>
                {busy ? <Spinner small /> : <Icon name="sparkles" size={14} />} Build with AI Agent
              </button>
            </div>
          </div>

          <h2 className="mw-h2">Quick-Start Projects</h2>
          <div className="mw-templates">
            {QUICK_STARTERS.map((c) => (
              <button
                key={c.id}
                type="button"
                className="mw-template is-quick"
                data-testid={`starter-card-${c.id}`}
                onClick={() => openCard(c)}
                disabled={!!busy}
              >
                <div className="mw-template-text">
                  <div className="mw-template-badges">
                    {c.badge && <span className={`starter-badge is-${c.badgeTone ?? 'teal'}`}>{c.badge}</span>}
                    {c.testTime && <em className="mono">{c.testTime}</em>}
                  </div>
                  <b>{c.mobileName ?? c.name}</b>
                  <span>{c.summary}</span>
                </div>
                <TemplateArt kind={c.art} size={66} />
              </button>
            ))}
          </div>

          <h2 className="mw-h2 mw-h2-secondary">More Starters</h2>
          <div className="mw-more-strip">
            {MORE_STARTERS.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`mw-more-chip ${c.id === 'blank' ? 'is-blank' : ''}`}
                data-testid={`starter-card-${c.id}`}
                onClick={() => openCard(c)}
                disabled={!!busy}
              >
                {c.id === 'blank' ? <Icon name="plus" size={14} /> : <TemplateArt kind={c.art} size={28} />}
                <span>{c.name}</span>
              </button>
            ))}
          </div>

          <h2 className="mw-h2">Recent Projects</h2>
          <div className="mw-recent">
            {projects.length === 0 && <div className="empty-note">No projects yet — pick a starter template above.</div>}
            {projects.slice(0, 5).map((p) => (
              <button key={p.id} type="button" className="mw-recent-row" onClick={() => onOpenProject(p.id)} disabled={!!busy}>
                <b>{p.name}</b>
                <span>
                  Edited {timeAgo(p.updatedAt)} · {p.components} parts · {p.errors ? `${p.errors} faults` : '0 faults'}
                  {p.warnings ? ` · ${p.warnings} warning${p.warnings === 1 ? '' : 's'}` : ''}
                </span>
              </button>
            ))}
          </div>
          <div className="mw-scroll-pad" />
        </div>
        <nav className="m-nav mw-nav">
          <button type="button" className="m-nav-btn is-active" onClick={() => promptRef.current?.focus()}>
            <Icon name="panelLeft" size={19} />
            <span>Dashboard</span>
          </button>
          <button type="button" className="m-nav-btn" onClick={() => (projects[0] ? onOpenProject(projects[0].id) : onOpenTemplate('tpl-obstacle-rover', { brokenDemo: true, projectName: 'rover_v1' }))}>
            <Icon name="layers" size={19} />
            <span>Workspace</span>
          </button>
          <button type="button" className="m-nav-btn" onClick={() => promptRef.current?.focus()}>
            <Icon name="sparkles" size={19} />
            <span>AI Co-Pilot</span>
          </button>
          <button type="button" className="m-nav-btn" onClick={() => (projects[0] ? onOpenRecent(projects[0].id, true) : onOpenTemplate('tpl-obstacle-rover', { brokenDemo: true, projectName: 'rover_v1' }))}>
            <Icon name="download" size={19} />
            <span>Export Kit</span>
          </button>
        </nav>
        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) handleImportFile(f);
            e.target.value = '';
          }}
        />
      </div>
    );
  }

  const quickAction = (label: string) => {
    if (label === 'Browse parts catalog') {
      setRailCategory('all');
      searchRef.current?.focus();
      setAnswer(
        catalog.length > 0
          ? `The Parts Library on the left lists ${catalog.length} verified components. Click a component to start a blank build with it, or open a starter template.`
          : 'The Parts Library is currently loading or unavailable. Try refreshing if no components appear.',
      );
    } else if (label === 'Import Project (.json)') {
      importRef.current?.click();
      setAnswer('Choose a Breadbox project .json file to import it — STL chassis files can be attached to a new build from the CAD panel once the project opens.');
    } else {
      setAnswer(
        'Breadbox is a verification-gated robotics studio: drag parts onto the 3D workbench, route pin-to-pin wires, compile real firmware, then simulate. Deterministic checkers catch shorts, overloads and brownouts — and the AI co-pilot can stage fixes you review before applying.',
      );
    }
  };

  return (
    <div className="welcome">
      <header className="welcome-topbar">
        <div className="wt-left">
          <div className="brand">
            <Icon name="logo" size={22} />
            <span className="brand-word">BREADBOX</span>
          </div>
          <div className="wt-crumbs">
            <button type="button" className="wt-crumb-link" onClick={() => promptRef.current?.focus()}>
              Dashboard
            </button>
            <Icon name="chevronRight" size={13} />
            <span>New Project</span>
          </div>
        </div>
        <div className="wt-center">
          <div className="mode-rocker is-preview" aria-hidden="true">
            <span className="mode-btn is-active">
              <Icon name="pencil" size={14} /> DESIGN
            </span>
            <span className="mode-btn">
              <Icon name="wire" size={14} /> WIRE
            </span>
            <span className="mode-btn">
              <Icon name="code" size={14} /> CODE
            </span>
            <span className="mode-btn">
              <Icon name="simulate" size={14} /> SIMULATE
            </span>
          </div>
        </div>
        <div className="wt-right">
          <span className="fault-pill is-ok">
            <span className="fault-dot" /> 0 Faults
          </span>
          <span className="engine-pill">
            <Icon name="chip" size={14} /> Engine: Local WASM Ready
          </span>
          <button type="button" className="icon-btn" onClick={onOpenClassroom} title="Classroom overview" aria-label="Classroom overview">
            <Icon name="user" size={16} />
          </button>
          <button type="button" className="btn btn-outline" onClick={() => importRef.current?.click()}>
            <Icon name="upload" size={14} /> Import Project (.json)
          </button>
        </div>
      </header>

      <div className="welcome-body">
        <aside className="welcome-left">
          <div className="wl-head">
            <b>Parts Library</b>
            <button type="button" className="mini-icon" onClick={() => searchRef.current?.focus()} title="Search parts" aria-label="Search parts">
              <Icon name="search" size={14} />
            </button>
          </div>
          <div className="search-box">
            <Icon name="search" size={15} />
            <input ref={searchRef} placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search parts" />
          </div>
          <div className="wl-section-title">Categories</div>
          <div className="wl-cats">
            {[
              { id: 'all', label: 'All Parts' },
              { id: 'board', label: 'Boards' },
              { id: 'power', label: 'Power' },
              { id: 'motion', label: 'Motion' },
              { id: 'sensors', label: 'Sensors' },
              { id: 'io', label: 'Displays & IO' },
              { id: 'mounts', label: 'Mounts' },
            ].map((c) => (
              <button key={c.id} type="button" className={`wl-cat ${railCategory === c.id ? 'is-active' : ''}`} onClick={() => setRailCategory(c.id)}>
                <Icon name={c.id === 'all' ? 'cube' : (categoryIcon(c.id === 'motion' ? 'driver' : c.id === 'sensors' ? 'sensor' : c.id === 'power' ? 'power' : c.id === 'board' ? 'board' : c.id === 'io' ? 'display' : 'mechanical')) as IconName} size={14} />
                {c.label}
              </button>
            ))}
          </div>
          <div className="wl-section-title">Starter Components</div>
          <div className="wl-parts">
            {filteredRail.slice(0, 8).map((p) => (
              <button key={p.id} type="button" className="wl-part" onClick={() => onStartWithPart(p.id)} title={`Start a blank canvas with ${p.name}`}>
                <PartThumb partId={p.id} color={p.shape?.color} size={72} />
                <span className="wl-part-text">
                  <b>{shortPartName(p)}</b>
                  <em className="mono">{partSpec(p)}</em>
                </span>
              </button>
            ))}
            {filteredRail.length === 0 && (
              <div className="empty-note">
                {catalog.length === 0 ? 'Parts catalog is loading or unavailable.' : 'No parts match your search.'}
              </div>
            )}
          </div>
        </aside>

        <main className="welcome-center">
          <div className="onboarding-card">
            <h1>Welcome to Breadbox</h1>
            <p className="onboarding-sub">A Figma for Robotics · Design, Wire, Simulate &amp; Build</p>
            <div className="onboarding-prompt">
              <label htmlFor="onb-prompt">What kind of IoT robot do you want to build today?</label>
              <textarea
                id="onb-prompt"
                ref={promptRef}
                placeholder="e.g., An autonomous obstacle-avoiding rover with HC-SR04 ultrasonic sensor and L298N motor driver…"
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    submitPrompt();
                  }
                }}
              />
              <div className="onb-prompt-foot">
                <span className="onb-hint mono">⌘/Ctrl + Enter to build</span>
                <div className="onb-prompt-btns">
                  <button type="button" className="btn btn-primary" onClick={submitPrompt} disabled={!!busy}>
                    {busy ? <Spinner small /> : <Icon name="sparkles" size={15} />} Build with AI Agent
                  </button>
                  <button type="button" className="icon-btn onb-mic" title="Voice input" aria-label="Voice input" onClick={() => startVoiceInput((t) => setPrompt((p) => (p ? p + ' ' + t : t)), onToast)}>
                    <Icon name="mic" size={16} />
                  </button>
                </div>
              </div>
            </div>

            <div className="starter-head-row">
              <div className="starter-head">Quick-Start Projects</div>
              <span className="starter-head-hint mono">Pre-wired · simulate in &lt;1 min</span>
            </div>
            <div className="starter-grid">
              {QUICK_STARTERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="starter-card is-quick"
                  data-testid={`starter-card-${c.id}`}
                  onClick={() => openCard(c)}
                  disabled={!!busy}
                >
                  <div className="starter-text">
                    <div className="starter-badges">
                      {c.badge && <span className={`starter-badge is-${c.badgeTone ?? 'teal'}`}>{c.badge}</span>}
                      {c.testTime && <em className="starter-time mono">{c.testTime}</em>}
                    </div>
                    <b>{c.name}</b>
                    <span>{c.summary}</span>
                  </div>
                  <div className="starter-art-wrap">
                    <TemplateArt kind={c.art} size={94} />
                  </div>
                </button>
              ))}
            </div>

            <div className="starter-secondary-head">More Starters</div>
            <div className="starter-secondary-strip">
              {MORE_STARTERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className={`starter-chip ${c.id === 'blank' ? 'is-blank' : ''}`}
                  data-testid={`starter-card-${c.id}`}
                  onClick={() => openCard(c)}
                  disabled={!!busy}
                >
                  {c.id === 'blank' ? (
                    <span className="starter-chip-plus">
                      <Icon name="plus" size={14} />
                    </span>
                  ) : (
                    <TemplateArt kind={c.art} size={34} />
                  )}
                  <span className="starter-chip-text">
                    <b>{c.name}</b>
                    <small>{c.summary}</small>
                  </span>
                </button>
              ))}
            </div>
            <div className="onb-foot">
              {busy ? (
                <span role="status">
                  <Spinner small /> {busy}
                </span>
              ) : (
                <span>Starter templates come pre-wired; run checks or ask AI Co-Pilot to fix any faults.</span>
              )}
            </div>
          </div>
        </main>

        <aside className="welcome-right">
          <div className="wr-head">
            <div className="wr-title">
              <Icon name="sparkles" size={17} />
              <b>AI Co-Pilot</b>
            </div>
            <span className="wr-status">
              <i className="ai-ready-dot" /> Ready to assist
            </span>
          </div>
          <div className="wr-body">
            <p>
              Hey! Describe your robot or select a template. I can generate the 3D layout, wire the electronics, write the firmware, and test it in simulation.
            </p>
            <div className="wr-section-title">Quick actions</div>
            <div className="wr-quick">
              {['How does Breadbox work?', 'Browse parts catalog', 'Import Project (.json)'].map((q) => (
                <button key={q} type="button" className="wr-quick-btn" onClick={() => quickAction(q)}>
                  <span className="wr-bullet" /> {q}
                </button>
              ))}
            </div>
            {answer && (
              <div className="wr-answer">
                <div className="agent-avatar">
                  <Icon name="logo" size={15} />
                </div>
                <p>{answer}</p>
              </div>
            )}
            <div className="wr-section-title">Recent projects</div>
            {projects.length > 0 ? (
              <div className="wr-recent">
                {projects.slice(0, 4).map((p) => (
                  <button key={p.id} type="button" className="wr-recent-row" onClick={() => onOpenProject(p.id)} disabled={!!busy}>
                    <span className="wr-recent-name">{p.name}</span>
                    <span className="wr-recent-meta mono">
                      {p.components} parts · {timeAgo(p.updatedAt)} · {p.errors ? `${p.errors} faults` : '0 faults'}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <div className="empty-note">No saved projects yet — pick a starter template to begin.</div>
            )}
          </div>
          <div className="wr-composer">
            <input
              placeholder="Ask anything or describe a robot…"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  submitPrompt();
                }
              }}
            />
            <button type="button" className="icon-btn" title="Voice input" aria-label="Voice input" onClick={() => startVoiceInput((t) => setPrompt((p) => (p ? p + ' ' + t : t)), onToast)}>
              <Icon name="mic" size={15} />
            </button>
            <button type="button" className="icon-btn composer-send" title="Build with AI Agent" aria-label="Build with AI Agent" onClick={submitPrompt} disabled={!!busy}>
              <Icon name="sparkles" size={15} />
            </button>
          </div>
        </aside>
      </div>

      <input
        ref={importRef}
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleImportFile(f);
          e.target.value = '';
        }}
      />
    </div>
  );
}
