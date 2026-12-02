import { useEffect, useState } from 'react';
import { useApp } from '../../state/store';
import { playback } from '../../engine/playback';
import { findClip } from '../../lib/helpers';
import { Icon } from '../Icons';
import type { IconName } from '../Icons';
import { Sheet } from '../common/Controls';
import { PreviewStage } from './PreviewStage';
import { Timeline } from './Timeline';
import { MediaSheet, ExportSheet } from './Sheets';
import {
  AudioPanel,
  CanvasPanel,
  EditPanel,
  EffectsPanel,
  FilterPanel,
  MotionPanel,
  SpeedPanel,
  StickerPanel,
  TextPanel,
  TransitionPanel,
} from './Panels';
import type { TabKey } from '../../lib/types';

const TABS: { key: TabKey; icon: IconName; label: string }[] = [
  { key: 'edit', icon: 'edit', label: 'Edit' },
  { key: 'audio', icon: 'music', label: 'Audio' },
  { key: 'text', icon: 'text', label: 'Text' },
  { key: 'stickers', icon: 'sticker', label: 'Stickers' },
  { key: 'filters', icon: 'filter', label: 'Filters' },
  { key: 'motion', icon: 'sparkle', label: 'Motion & FX' },
  { key: 'speed', icon: 'speed', label: 'Speed' },
  { key: 'transitions', icon: 'transition', label: 'Transition' },
  { key: 'canvas', icon: 'canvas', label: 'Canvas' },
  { key: 'effects', icon: 'effects', label: 'Effects' },
];

function PanelFor({ tab }: { tab: TabKey }) {
  switch (tab) {
    case 'edit':
      return <EditPanel />;
    case 'audio':
      return <AudioPanel />;
    case 'text':
      return <TextPanel />;
    case 'stickers':
      return <StickerPanel />;
    case 'filters':
      return <FilterPanel />;
    case 'motion':
      return <MotionPanel />;
    case 'speed':
      return <SpeedPanel />;
    case 'transitions':
      return <TransitionPanel />;
    case 'canvas':
      return <CanvasPanel />;
    case 'effects':
      return <EffectsPanel />;
    default:
      return null;
  }
}

export function EditorScreen() {
  const project = useApp((s) => s.project);
  const selectedClipId = useApp((s) => s.selectedClipId);
  const tab = useApp((s) => s.tab);
  const sheet = useApp((s) => s.sheet);
  const backHome = useApp((s) => s.backHome);
  const openTab = useApp((s) => s.openTab);
  const openSheet = useApp((s) => s.openSheet);
  const undo = useApp((s) => s.undo);
  const redo = useApp((s) => s.redo);
  const canUndo = useApp((s) => s.historyPast.length > 0);
  const canRedo = useApp((s) => s.historyFuture.length > 0);
  const setProjectName = useApp((s) => s.setProjectName);
  const splitSelected = useApp((s) => s.splitSelected);
  const deleteSelected = useApp((s) => s.deleteSelected);

  const [editingName, setEditingName] = useState(false);
  const [nameVal, setNameVal] = useState('');

  // keyboard shortcuts (desktop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
        return;
      }
      if (meta && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
        return;
      }
      if (meta && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        useApp.getState().duplicateSelected();
        return;
      }
      switch (e.key) {
        case ' ':
          e.preventDefault();
          playback.toggle();
          break;
        case 's':
        case 'S':
          splitSelected();
          break;
        case 'l':
        case 'L':
          useApp.getState().toggleLoop();
          break;
        case 'g':
        case 'G': {
          const order = ['none', 'thirds', 'safe'] as const;
          const cur = useApp.getState().guides;
          const next = order[(order.indexOf(cur) + 1) % order.length];
          useApp.getState().setGuides(next);
          break;
        }
        case 'Delete':
        case 'Backspace':
          if (useApp.getState().selectedClipId) deleteSelected();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          playback.seek(playback.time - (e.shiftKey ? 1 : 1 / 30));
          break;
        case 'ArrowRight':
          e.preventDefault();
          playback.seek(playback.time + (e.shiftKey ? 1 : 1 / 30));
          break;
        default:
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, splitSelected, deleteSelected]);

  if (!project) return null;

  const selClip = selectedClipId ? findClip(project, selectedClipId) : null;
  const isMedia = selClip?.kind === 'video' || selClip?.kind === 'image';
  const activeTab = TABS.find((t) => t.key === tab);

  return (
    <div className="editor">
      <header className="topbar">
        <button className="icon-btn" onClick={() => void backHome()} aria-label="Back">
          <Icon name="back" size={20} />
        </button>
        {editingName ? (
          <input
            className="name-input"
            autoFocus
            value={nameVal}
            onChange={(e) => setNameVal(e.target.value)}
            onBlur={() => {
              setProjectName(nameVal.trim() || 'Untitled project');
              setEditingName(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
            }}
          />
        ) : (
          <button
            className="project-name"
            onClick={() => {
              setNameVal(project.name);
              setEditingName(true);
            }}
          >
            {project.name}
          </button>
        )}
        <div className="topbar-actions">
          <button className="icon-btn" onClick={undo} disabled={!canUndo} aria-label="Undo">
            <Icon name="undo" size={19} />
          </button>
          <button className="icon-btn" onClick={redo} disabled={!canRedo} aria-label="Redo">
            <Icon name="redo" size={19} />
          </button>
          <button className="btn-accent sm" onClick={() => openSheet('export')}>
            <Icon name="download" size={15} /> Export
          </button>
        </div>
      </header>

      <div className="stage-wrap">
        <PreviewStage />
      </div>

      {selClip && (
        <div className="quickbar">
          <button className="quick-btn" onClick={splitSelected}>
            <Icon name="scissors" size={17} />
            <span>Split</span>
          </button>
          {isMedia && (
            <button className="quick-btn" onClick={() => openTab('speed')}>
              <Icon name="speed" size={17} />
              <span>Speed</span>
            </button>
          )}
          {isMedia && (
            <button className="quick-btn" onClick={() => openTab('filters')}>
              <Icon name="filter" size={17} />
              <span>Filter</span>
            </button>
          )}
          {selClip.kind === 'text' && (
            <button className="quick-btn" onClick={() => openTab('text')}>
              <Icon name="text" size={17} />
              <span>Style</span>
            </button>
          )}
          <button className="quick-btn danger" onClick={deleteSelected}>
            <Icon name="trash" size={17} />
            <span>Delete</span>
          </button>
        </div>
      )}

      <nav className="tabs" aria-label="Editing tools">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`tab${tab === t.key ? ' active' : ''}`}
            onClick={() => openTab(tab === t.key ? null : t.key)}
          >
            <Icon name={t.icon} size={19} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>

      <div className="timeline-wrap">
        <Timeline />
      </div>

      {tab && activeTab && (
        <Sheet title={activeTab.label} onClose={() => openTab(null)} tall={tab === 'text' || tab === 'filters' || tab === 'stickers' || tab === 'motion' || tab === 'effects'}>
          <PanelFor tab={tab} />
        </Sheet>
      )}
      {sheet === 'media' && <MediaSheet />}
      {sheet === 'export' && <ExportSheet />}
    </div>
  );
}