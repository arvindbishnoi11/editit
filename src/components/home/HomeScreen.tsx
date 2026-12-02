import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../state/store';
import { Icon, LogoMark } from '../Icons';
import { Sheet } from '../common/Controls';
import { getExportBlob } from '../../lib/db';
import { fmtBytes, fmtDuration } from '../../lib/helpers';
import { downloadBlob, shareBlob } from '../../engine/exporter';
import type { ExportItem, ProjectMeta } from '../../lib/types';

export function HomeScreen() {
  const projects = useApp((s) => s.projects);
  const exports = useApp((s) => s.exports);
  const canInstall = useApp((s) => s.canInstall);
  const newProject = useApp((s) => s.newProject);
  const createDemoProject = useApp((s) => s.createDemoProject);
  const openProject = useApp((s) => s.openProject);
  const deleteProject = useApp((s) => s.deleteProject);
  const renameProject = useApp((s) => s.renameProject);
  const duplicateProject = useApp((s) => s.duplicateProject);
  const deleteExport = useApp((s) => s.deleteExport);
  const installApp = useApp((s) => s.installApp);

  const [menuFor, setMenuFor] = useState<ProjectMeta | null>(null);
  const [renameFor, setRenameFor] = useState<ProjectMeta | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [viewExport, setViewExport] = useState<ExportItem | null>(null);
  const [exportUrl, setExportUrl] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<ProjectMeta | null>(null);
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name' | 'long'>('recent');
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list = projects;
    if (q) list = list.filter((p) => p.name.toLowerCase().includes(q));
    if (sortBy === 'name') list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    else if (sortBy === 'long') list = [...list].sort((a, b) => b.duration - a.duration);
    else list = [...list].sort((a, b) => b.updatedAt - a.updatedAt);
    return list;
  }, [projects, query, sortBy]);

  useEffect(() => {
    try {
      navigator.storage?.estimate?.().then((e) => setStorage({ usage: e.usage ?? 0, quota: e.quota ?? 0 })).catch(() => undefined);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    if (viewExport) {
      void getExportBlob(viewExport.id).then((blob) => {
        if (!blob) return;
        url = URL.createObjectURL(blob);
        if (!cancelled) setExportUrl(url);
        else URL.revokeObjectURL(url);
      });
    } else {
      setExportUrl(null);
    }
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [viewExport]);

  return (
    <div className="home">
      <header className="home-head">
        <div className="home-brand">
          <LogoMark size={38} />
          <div>
            <h1>editit</h1>
            <p>Free pro video editor — everything stays on your device</p>
          </div>
        </div>
        {canInstall && (
          <button className="btn-ghost install-btn" onClick={() => void installApp()}>
            <Icon name="download" size={16} /> Install app
          </button>
        )}
      </header>

      <button className="new-project" onClick={newProject}>
        <span className="new-project-icon">
          <Icon name="plus" size={26} />
        </span>
        <span className="new-project-text">
          <strong>New project</strong>
          <small>Videos, photos & music — edit like a pro</small>
        </span>
        <Icon name="back" size={20} className="rot180" />
      </button>

      <button className="new-project demo" onClick={() => void createDemoProject()}>
        <span className="new-project-icon demo-icon" aria-hidden>
          🎬
        </span>
        <span className="new-project-text">
          <strong>Try demo project</strong>
          <small>Auto-generated video, music & effects — instant fun</small>
        </span>
        <Icon name="back" size={20} className="rot180" />
      </button>

      <section className="home-section">
        <h2>
          <Icon name="folder" size={16} /> Projects
        </h2>
        {projects.length > 0 && (
          <div className="home-search-row">
            <input
              className="text-input"
              placeholder="Search projects…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <div className="sort-chips">
              {(
                [
                  { key: 'recent', label: 'Recent' },
                  { key: 'name', label: 'A–Z' },
                  { key: 'long', label: 'Longest' },
                ] as const
              ).map((o) => (
                <button
                  key={o.key}
                  type="button"
                  className={`chip mini${sortBy === o.key ? ' active' : ''}`}
                  onClick={() => setSortBy(o.key)}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {projects.length === 0 ? (
          <div className="empty-state">
            <Icon name="film" size={34} />
            <p>No projects yet</p>
            <small>Tap “New project” to start editing</small>
          </div>
        ) : shown.length === 0 ? (
          <div className="empty-state small">
            <p>No projects match “{query}”</p>
          </div>
        ) : (
          <div className="project-grid">
            {shown.map((p) => (
              <div key={p.id} className="project-card" onClick={() => void openProject(p.id)}>
                <div className="project-cover">
                  {p.cover ? (
                    <img src={p.cover} alt="" />
                  ) : (
                    <div className="project-cover-fallback">
                      <Icon name="film" size={26} />
                    </div>
                  )}
                  <span className="project-badge">{p.ratio === 'orig' ? 'ORIG' : p.ratio}</span>
                  <span className="project-badge time">{fmtDuration(p.duration)}</span>
                  <button
                    className="project-menu"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuFor(p);
                    }}
                    aria-label="Project options"
                  >
                    <Icon name="dots" size={18} />
                  </button>
                </div>
                <div className="project-info">
                  <strong>{p.name}</strong>
                  <small>
                    {p.clipCount} clip{p.clipCount === 1 ? '' : 's'} ·{' '}
                    {new Date(p.updatedAt).toLocaleDateString()}
                  </small>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="home-section">
        <h2>
          <Icon name="save" size={16} /> Exports
        </h2>
        {exports.length === 0 ? (
          <div className="empty-state small">
            <p>Exported videos appear here</p>
          </div>
        ) : (
          <div className="export-list">
            {exports.map((e) => (
              <div key={e.id} className="export-row" onClick={() => setViewExport(e)}>
                <span className="export-icon">
                  <Icon name="play" size={16} />
                </span>
                <div className="export-meta">
                  <strong>{e.name}</strong>
                  <small>
                    {fmtDuration(e.duration)} · {fmtBytes(e.size)} · {e.ext.toUpperCase()} ·{' '}
                    {new Date(e.createdAt).toLocaleString()}
                  </small>
                </div>
                <Icon name="back" size={16} className="rot180 dim" />
              </div>
            ))}
          </div>
        )}
      </section>

      <footer className="home-foot">
        editit v1.1 · open-web editing engine (Canvas + WebAudio + MediaRecorder) · works offline
        {storage && storage.quota > 0 && (
          <>
            <br />
            <span className="dim">
              {fmtBytes(storage.usage)} of {fmtBytes(storage.quota)} device storage used
            </span>
          </>
        )}
      </footer>

      {/* project menu */}
      {menuFor && (
        <Sheet title={menuFor.name} onClose={() => setMenuFor(null)}>
          <div className="menu-list">
            <button
              className="menu-item"
              onClick={() => {
                setRenameFor(menuFor);
                setRenameVal(menuFor.name);
                setMenuFor(null);
              }}
            >
              <Icon name="edit" size={18} /> Rename
            </button>
            <button
              className="menu-item"
              onClick={() => {
                void duplicateProject(menuFor.id);
                setMenuFor(null);
              }}
            >
              <Icon name="copy" size={18} /> Duplicate
            </button>
            <button
              className="menu-item danger"
              onClick={() => {
                setConfirmDelete(menuFor);
                setMenuFor(null);
              }}
            >
              <Icon name="trash" size={18} /> Delete project
            </button>
          </div>
        </Sheet>
      )}

      {/* rename */}
      {renameFor && (
        <Sheet title="Rename project" onClose={() => setRenameFor(null)}>
          <input
            className="text-input"
            autoFocus
            value={renameVal}
            onChange={(e) => setRenameVal(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void renameProject(renameFor.id, renameVal.trim() || 'Untitled project');
                setRenameFor(null);
              }
            }}
            placeholder="Project name"
          />
          <div className="row-gap">
            <button
              className="btn-primary"
              onClick={() => {
                void renameProject(renameFor.id, renameVal.trim() || 'Untitled project');
                setRenameFor(null);
              }}
            >
              Save
            </button>
          </div>
        </Sheet>
      )}

      {/* delete confirm */}
      {confirmDelete && (
        <Sheet title="Delete project?" onClose={() => setConfirmDelete(null)}>
          <p className="hint">
            “{confirmDelete.name}” and its unused media will be removed from this device. This cannot
            be undone.
          </p>
          <div className="row-gap">
            <button className="btn-ghost" onClick={() => setConfirmDelete(null)}>
              Cancel
            </button>
            <button
              className="btn-danger"
              onClick={() => {
                void deleteProject(confirmDelete.id);
                setConfirmDelete(null);
              }}
            >
              Delete
            </button>
          </div>
        </Sheet>
      )}

      {/* export viewer */}
      {viewExport && (
        <Sheet title={viewExport.name} onClose={() => setViewExport(null)} tall>
          {exportUrl ? (
            <video className="export-video" src={exportUrl} controls playsInline />
          ) : (
            <div className="empty-state small">
              <p>Loading…</p>
            </div>
          )}
          <div className="row-gap">
            <button
              className="btn-primary"
              onClick={() => {
                void getExportBlob(viewExport.id).then((b) => {
                  if (b) downloadBlob(b, `${viewExport.name}.${viewExport.ext}`);
                });
              }}
            >
              <Icon name="download" size={16} /> Download
            </button>
            <button
              className="btn-ghost"
              onClick={() => {
                void getExportBlob(viewExport.id).then((b) => {
                  if (b) void shareBlob(b, `${viewExport.name}.${viewExport.ext}`, viewExport.mime);
                });
              }}
            >
              <Icon name="share" size={16} /> Share
            </button>
            <button
              className="btn-danger"
              onClick={() => {
                void deleteExport(viewExport.id);
                setViewExport(null);
              }}
            >
              <Icon name="trash" size={16} /> Delete
            </button>
          </div>
        </Sheet>
      )}
    </div>
  );
}