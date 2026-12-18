import type { MouseEvent as ReactMouseEvent, RefObject } from 'react';
import type { Part, ProjectDoc } from '../types';
import { Icon } from './icons';
import { PartThumb } from './glyphs';
import { Kbd } from './controls';
import {
  CATEGORY_FILTERS,
  categoryLabel,
  compShort,
  matchesCategory,
  partSpec,
  shortPartName,
} from './helpers';

export interface PartsPanelProps {
  catalog: Part[];
  doc: ProjectDoc;
  leftTab: 'parts' | 'outliner';
  onLeftTab: (t: 'parts' | 'outliner') => void;
  catQuery: string;
  onCatQuery: (q: string) => void;
  catCategory: string;
  onCatCategory: (c: string) => void;
  onAddPart: (partId: string) => void;
  onDragPartStart: (part: Part, e: ReactMouseEvent) => void;
  onGenerateStl: () => void;
  readOnly: boolean;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  hiddenIds: Set<string>;
  onToggleHidden: (id: string) => void;
  onToggleLock: (id: string) => void;
  faultComponents: Set<string>;
  onSelectNet?: (netId: string) => void;
  onCollapse?: () => void;
  onDelete?: () => void;
  searchRef?: RefObject<HTMLInputElement | null>;
}

export function PartsPanel(props: PartsPanelProps) {
  const { leftTab, onLeftTab, onCollapse } = props;
  return (
    <div className="side-card left-card">
      <div className="card-tabs">
        <button type="button" className={`card-tab ${leftTab === 'parts' ? 'is-active' : ''}`} onClick={() => onLeftTab('parts')}>
          <Icon name="cube" size={14} /> Parts
        </button>
        <button type="button" className={`card-tab ${leftTab === 'outliner' ? 'is-active' : ''}`} onClick={() => onLeftTab('outliner')}>
          <Icon name="layers" size={14} /> Outliner
        </button>
        {onCollapse && (
          <button type="button" className="card-collapse" onClick={onCollapse} title="Collapse panel" aria-label="Collapse panel">
            <Icon name="chevronLeft" size={14} />
          </button>
        )}
      </div>
      {leftTab === 'parts' ? <PartsLibraryContent {...props} /> : <OutlinerContent {...props} />}
    </div>
  );
}

export function PartsLibraryContent({
  catalog,
  catQuery,
  onCatQuery,
  catCategory,
  onCatCategory,
  onAddPart,
  onDragPartStart,
  onGenerateStl,
  readOnly,
  searchRef,
}: PartsPanelProps) {
  const q = catQuery.trim().toLowerCase();
  const filtered = catalog.filter(
    (p) => matchesCategory(p, catCategory) && (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)),
  );
  return (
    <div className="parts-content">
      <div className="search-box">
        <Icon name="search" size={15} />
        <input
          ref={searchRef}
          placeholder="Search components…"
          value={catQuery}
          onChange={(e) => onCatQuery(e.target.value)}
          aria-label="Search components"
        />
        <Kbd>/</Kbd>
      </div>
      <div className="filter-pills">
        {CATEGORY_FILTERS.map((c) => (
          <button key={c.id} type="button" className={`filter-pill ${catCategory === c.id ? 'is-active' : ''}`} onClick={() => onCatCategory(c.id)}>
            {c.label}
          </button>
        ))}
      </div>
      <div className="part-grid">
        {filtered.map((p) => (
          <button
            key={p.id}
            type="button"
            className="part-tile"
            title={`${p.name} — ${p.education?.summary ?? ''}`}
            onMouseDown={(e) => {
              if (!readOnly && e.button === 0) onDragPartStart(p, e);
            }}
            onKeyDown={(e) => {
              if (!readOnly && (e.key === 'Enter' || e.key === ' ')) {
                e.preventDefault();
                onAddPart(p.id);
              }
            }}
          >
            <span className="part-tile-art">
              <PartThumb partId={p.id} color={p.shape?.color} size={88} />
            </span>
            <span className="part-tile-name">{p.name.replace(/\s*\(.*\)\s*$/, '')}</span>
            <span className="part-tile-spec mono">{partSpec(p)}</span>
          </button>
        ))}
        {filtered.length === 0 && <div className="empty-note">No parts match “{catQuery}”.</div>}
      </div>
      <button type="button" className="btn btn-ghost stl-btn" onClick={onGenerateStl}>
        <Icon name="plus" size={15} /> Generate Custom STL with AI
      </button>
    </div>
  );
}

export function OutlinerContent({
  catalog,
  doc,
  selectedId,
  onSelect,
  hiddenIds,
  onToggleHidden,
  onToggleLock,
  faultComponents,
  onSelectNet,
  readOnly,
  onDelete,
}: PartsPanelProps) {
  const comps = Object.entries(doc.components).map(([id, comp]) => ({
    id,
    comp,
    part: catalog.find((p) => p.id === comp.partId),
  }));
  const electronics = comps.filter((c) => c.part?.category !== 'mechanical');
  const mechanical = comps.filter((c) => c.part?.category === 'mechanical');
  const nets = Object.entries(doc.nets);

  const row = (id: string, name: string, sub: string, opts?: { canLock?: boolean; netId?: string }) => {
    const comp = doc.components[id];
    const hidden = hiddenIds.has(id);
    const fault = faultComponents.has(id);
    return (
      <div
        key={opts?.netId ?? id}
        className={`outliner-row ${selectedId === id ? 'is-selected' : ''} ${hidden ? 'is-hidden' : ''}`}
        onClick={() => {
          if (opts?.netId && onSelectNet) onSelectNet(opts.netId);
          else onSelect(id);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && onSelect(id)}
      >
        <span className={`outliner-dot ${fault ? 'is-fault' : ''}`} title={fault ? 'Has a diagnostic' : 'No issues'} />
        <span className="outliner-text">
          <span className="outliner-name">{name}</span>
          <span className="outliner-sub mono">{sub}</span>
        </span>
        <span className="outliner-actions" onClick={(e) => e.stopPropagation()}>
          {opts?.canLock && (
            <button type="button" className="mini-icon" title={comp?.locked ? 'Unlock' : 'Lock position'} onClick={() => onToggleLock(id)}>
              <Icon name={comp?.locked ? 'lock' : 'unlock'} size={13} />
            </button>
          )}
          <button type="button" className="mini-icon" title={hidden ? 'Show' : 'Hide'} onClick={() => onToggleHidden(id)}>
            <Icon name={hidden ? 'eyeOff' : 'eye'} size={13} />
          </button>
          <button
            type="button"
            className="mini-icon"
            title="Focus"
            onClick={() => {
              if (opts?.netId) {
                const net = doc.nets[opts.netId];
                if (net?.connections[0]) onSelect(net.connections[0].componentId);
                onSelectNet?.(opts.netId);
              } else onSelect(id);
            }}
          >
            <Icon name="crosshair" size={13} />
          </button>
        </span>
      </div>
    );
  };

  return (
    <div className="outliner">
      <div className="outliner-group-title">Electronics <span className="muted">{electronics.length}</span></div>
      {electronics.map(({ id, comp, part }) =>
        row(id, comp.label ?? part?.name ?? id, `${compShort(doc, catalog, id)} · ${part ? categoryLabel(part.category) : 'part'}`, { canLock: !readOnly }),
      )}
      {mechanical.length > 0 && (
        <>
          <div className="outliner-group-title">Mechanical / STLs <span className="muted">{mechanical.length}</span></div>
          {mechanical.map(({ id, comp, part }) => row(id, comp.label ?? part?.name ?? id, `${compShort(doc, catalog, id)} · mount`, { canLock: !readOnly }))}
        </>
      )}
      <div className="outliner-group-title">Wires <span className="muted">{nets.length}</span></div>
      {nets.map(([nid, net]) =>
        row(
          net.connections[0]?.componentId ?? nid,
          net.name ?? nid,
          `${net.kind} · ${net.connections.length} pins`,
          { netId: nid },
        ),
      )}
      {selectedId && !readOnly && onDelete && (
        <button type="button" className="btn btn-ghost btn-danger-text outliner-delete" onClick={onDelete}>
          <Icon name="trash" size={14} /> Delete selected component
        </button>
      )}
    </div>
  );
}

export function OutlinerMini({ catalog, doc }: { catalog: Part[]; doc: ProjectDoc }) {
  return (
    <div className="outliner-mini">
      {Object.entries(doc.components).map(([id, comp]) => (
        <span key={id} className="outliner-chip">
          {comp.label ?? shortPartName(catalog.find((p) => p.id === comp.partId), id)}
        </span>
      ))}
    </div>
  );
}
