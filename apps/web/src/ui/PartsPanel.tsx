import { useEffect, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react';
import type { Part, ProjectDoc } from '../types';
import { Icon } from './icons';
import { PartThumb } from './glyphs';
import { Kbd } from './controls';
import { cadItemKey, cadItemLabel } from './ExportKit';
import {
  CATEGORY_FILTERS,
  categoryLabel,
  compShort,
  matchesCategory,
  partSpec,
  shortPartName,
} from './helpers';

export const CAD_KIND_LABELS: Record<string, string> = {
  plate: 'Rover Baseplate',
  enclosure: 'Enclosure + Lid',
  standoffs: 'PCB Standoffs',
  'bracket-motor': 'TT Motor Bracket',
  'bracket-servo': 'SG90 Mount',
  'bracket-ultrasonic': 'HC-SR04 Bracket',
  custom: 'Custom Model',
};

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
  onSelect: (id: string | null, additive?: boolean) => void;
  hiddenIds: Set<string>;
  onToggleHidden: (id: string) => void;
  onToggleLock: (id: string) => void;
  faultComponents: Set<string>;
  onSelectNet?: (netId: string) => void;
  onCollapse?: () => void;
  onDelete?: () => void;
  searchRef?: RefObject<HTMLInputElement | null>;
  onAddCad?: (kind: string) => void;
  cadItems?: Array<{ kind: string; id?: string; status: string; options?: Record<string, any> }>;
  selectedCadKind?: string | null;
  onSelectCad?: (kind: string) => void;
  onDeleteCad?: (kind: string) => void;
  onToggleCadVisible?: (kind: string) => void;
  cadHidden?: Set<string>;
  onRename?: (id: string, label: string) => void;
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

const PARTS_PAGE_SIZE = 60;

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
  onAddCad,
}: PartsPanelProps) {
  const [visibleCount, setVisibleCount] = useState(PARTS_PAGE_SIZE);
  const q = catQuery.trim().toLowerCase();
  useEffect(() => {
    setVisibleCount(PARTS_PAGE_SIZE);
  }, [catCategory, q]);
  const filtered = catalog.filter(
    (p) => matchesCategory(p, catCategory) && (!q || `${p.id} ${p.name} ${p.category} ${p.education?.summary ?? ''}`.toLowerCase().includes(q)),
  );
  const displayed = q ? filtered : filtered.slice(0, visibleCount);
  const remaining = q ? 0 : Math.max(0, filtered.length - displayed.length);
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
        {displayed.map((p) => (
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
      {remaining > 0 && (
        <button
          type="button"
          className="btn btn-outline btn-xs"
          style={{ width: '100%', marginTop: 8, justifyContent: 'center' }}
          onClick={() => setVisibleCount((c) => c + PARTS_PAGE_SIZE)}
          data-testid="parts-show-more-btn"
        >
          Show more ({remaining} remaining)
        </button>
      )}
      {onAddCad && (catCategory === 'all' || catCategory === 'mounts') && !q && (
        <div className="cad-quick-add">
          <div className="cad-quick-title">Chassis &amp; Print · Parametric CAD</div>
          {[
            { kind: 'plate', label: 'Rover Baseplate' },
            { kind: 'enclosure', label: 'Enclosure + Lid' },
            { kind: 'standoffs', label: 'PCB Standoffs' },
            { kind: 'bracket-motor', label: 'TT Motor Bracket' },
            { kind: 'bracket-servo', label: 'SG90 Mount' },
            { kind: 'bracket-ultrasonic', label: 'HC-SR04 Bracket' },
          ].map((c) => (
            <button
              key={c.kind}
              type="button"
              className="cad-quick-btn"
              disabled={readOnly}
              onClick={() => { if (!readOnly) onAddCad(c.kind); }}
              title={readOnly ? 'Read-only project' : `Add parametric ${c.label} (watertight manifold STL/3MF)`}
            >
              <Icon name="printer" size={13} />
              <span>{c.label}</span>
              <span className="mono">+</span>
            </button>
          ))}
        </div>
      )}
      <button
        type="button"
        className="btn btn-ghost stl-btn"
        disabled={readOnly}
        onClick={() => { if (!readOnly) onGenerateStl(); }}
      >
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
  cadItems,
  selectedCadKind,
  onSelectCad,
  onDeleteCad,
  onToggleCadVisible,
  cadHidden,
  onRename,
}: PartsPanelProps) {
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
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
        onClick={(e) => {
          if (opts?.netId && onSelectNet) onSelectNet(opts.netId);
          else onSelect(id, e.shiftKey);
        }}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => e.key === 'Enter' && onSelect(id)}
      >
        <span className={`outliner-dot ${fault ? 'is-fault' : ''}`} title={fault ? 'Has a diagnostic' : 'No issues'} />
        <span className="outliner-text">
          {renamingId === id ? (
            <input
              className="outliner-rename-input"
              autoFocus
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onBlur={() => {
                if (renameVal.trim()) onRename?.(id, renameVal.trim());
                setRenamingId(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') setRenamingId(null);
              }}
            />
          ) : (
            <span
              className="outliner-name"
              title="Double-click to rename"
              onDoubleClick={(e) => {
                e.stopPropagation();
                if (!readOnly && onRename && !opts?.netId) {
                  setRenameVal(name);
                  setRenamingId(id);
                }
              }}
            >
              {name}
            </span>
          )}
          <span className="outliner-sub mono">{sub}</span>
        </span>
        <span className="outliner-actions" onClick={(e) => e.stopPropagation()}>
          {opts?.canLock && onRename && !opts?.netId && (
            <button type="button" className="mini-icon" title="Rename" onClick={() => { setRenameVal(name); setRenamingId(id); }}>
              <Icon name="pencil" size={12} />
            </button>
          )}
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
      {cadItems && cadItems.length > 0 && (
        <>
          <div className="outliner-group-title">Printable CAD <span className="muted">{cadItems.length}</span></div>
          {cadItems.map((item) => {
            const key = cadItemKey(item);
            const label = item.kind === 'custom' ? cadItemLabel(item) : CAD_KIND_LABELS[item.kind] ?? item.kind;
            return (
              <div
                key={key}
                className={`outliner-row cad-outliner-row ${selectedCadKind === key ? 'is-selected' : ''} ${cadHidden?.has(key) ? 'is-hidden' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => onSelectCad?.(key)}
                onKeyDown={(e) => e.key === 'Enter' && onSelectCad?.(key)}
              >
                <span className="outliner-dot" />
                <span className="outliner-text">
                  <span className="outliner-name">{label}</span>
                  <span className="outliner-sub mono">{item.status} · manifold-3d</span>
                </span>
                <span className="outliner-actions" onClick={(e) => e.stopPropagation()}>
                  {onToggleCadVisible && (
                    <button type="button" className="mini-icon" title={cadHidden?.has(key) ? 'Show' : 'Hide'} onClick={() => onToggleCadVisible(key)}>
                      <Icon name={cadHidden?.has(key) ? 'eyeOff' : 'eye'} size={13} />
                    </button>
                  )}
                  {onDeleteCad && !readOnly && (
                    <button type="button" className="mini-icon" title="Delete CAD part" onClick={() => onDeleteCad(key)}>
                      <Icon name="trash" size={13} />
                    </button>
                  )}
                </span>
              </div>
            );
          })}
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
