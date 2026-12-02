import { create } from 'zustand';
import { immer } from 'zustand/middleware/immer';
import type {
  Asset,
  AudioClip,
  BlendMode,
  Clip,
  CustomFilter,
  ExportItem,
  FilterParams,
  MediaClip,
  MotionType,
  Project,
  ProjectMeta,
  RatioKey,
  Screen,
  StickerAnim,
  StickerClip,
  TabKey,
  TextClip,
  Toast,
  Track,
  TrackKind,
  TextStyle,
  VoiceFx,
} from '../lib/types';
import * as db from '../lib/db';
import { collectAssetIds, emptyProject, engine } from '../engine/media';
import { generateDemoMedia } from '../engine/demo';
import { playback } from '../engine/playback';
import { renderFrame } from '../engine/render';
import { isExporting } from '../engine/exporter';
import {
  baseName,
  clamp,
  clipEnd,
  clipLen,
  deepClone,
  findClip,
  projectDuration,
  reflowVideoTrack,
  setHapticsEnabled,
  uid,
  vibrate,
} from '../lib/helpers';
import { DEFAULT_TEXT_STYLE, resolveFilterParams, resolveRatio } from '../lib/constants';

type MediaClipPatch = Partial<MediaClip>;

function ensureTrack(p: Project, kind: TrackKind): Track {
  let t = p.tracks.find((x) => x.kind === kind);
  if (!t) {
    t = { id: uid('trk'), kind, clips: [] };
    p.tracks.push(t);
  }
  return t;
}

function normalizeProject(p: Project): Project {
  const kinds: TrackKind[] = ['video', 'audio', 'text', 'sticker'];
  for (const k of kinds) ensureTrack(p, k);
  p.tracks = p.tracks.filter((t) => kinds.includes(t.kind));
  if (!p.effects) p.effects = { vignette: 0, grain: 0, shake: 0, glow: 0 };
  if (!p.bg) p.bg = { type: 'blur', color: '#000000' };
  if (!p.origW) p.origW = 0;
  if (!p.origH) p.origH = 0;
  for (const t of p.tracks) {
    t.clips.sort((a, b) => a.start - b.start);
    for (const c of t.clips) {
      if (c.volume === undefined) c.volume = 1;
      if (c.muted === undefined) c.muted = false;
      if ((c.kind === 'video' || c.kind === 'image') && !c.transform)
        c.transform = { rotate: 0, flipH: false, flipV: false };
      if (c.kind === 'video') {
        if (!c.speed) c.speed = 1;
        if (!c.filter) c.filter = { preset: 'none', intensity: 0, params: {} };
      }
    }
  }
  return p;
}

function kindOf(file: File): Asset['kind'] | null {
  const t = file.type;
  if (t.startsWith('video/')) return 'video';
  if (t.startsWith('image/')) return 'image';
  if (t.startsWith('audio/')) return 'audio';
  const ext = (file.name.split('.').pop() ?? '').toLowerCase();
  if (['mp4', 'mov', 'mkv', 'webm', 'm4v', '3gp', 'avi'].includes(ext)) return 'video';
  if (['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'heic', 'heif'].includes(ext)) return 'image';
  if (['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'flac', 'opus', 'amr'].includes(ext)) return 'audio';
  return null;
}

function probeVideo(file: Blob): Promise<{ duration: number; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timeout'));
    }, 15000);
    const cleanup = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
    };
    v.onloadedmetadata = () => {
      const info = { duration: v.duration || 0, width: v.videoWidth || 0, height: v.videoHeight || 0 };
      cleanup();
      v.src = '';
      resolve(info);
    };
    v.onerror = () => {
      cleanup();
      reject(new Error('decode error'));
    };
    v.src = url;
  });
}

function probeImage(file: Blob): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const info = { width: img.naturalWidth, height: img.naturalHeight };
      URL.revokeObjectURL(url);
      resolve(info);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image decode error'));
    };
    img.src = url;
  });
}

async function probeAudio(file: Blob): Promise<{ duration: number }> {
  const actx = engine.ensureContext();
  if (!actx) return { duration: 0 };
  try {
    const buf = await file.arrayBuffer();
    const audio = await actx.decodeAudioData(buf.slice(0));
    return { duration: audio.duration || 0 };
  } catch {
    return { duration: 0 };
  }
}

function imagePoster(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const tw = Math.min(320, img.naturalWidth || 320);
        const th = Math.max(2, Math.round((tw * (img.naturalHeight || 180)) / Math.max(1, img.naturalWidth || 320)));
        const c = document.createElement('canvas');
        c.width = tw;
        c.height = th;
        const x = c.getContext('2d');
        if (!x) return resolve(null);
        x.drawImage(img, 0, 0, tw, th);
        resolve(c.toDataURL('image/jpeg', 0.72));
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// PWA install (captured beforeinstallprompt)
interface InstallPromptLike {
  prompt: () => Promise<{ outcome?: string }>;
}
let deferredInstall: InstallPromptLike | null = null;

export function captureInstallPrompt(e: Event): void {
  e.preventDefault();
  deferredInstall = e as unknown as InstallPromptLike;
  useApp.setState({ canInstall: true });
}

export function canInstallApp(): boolean {
  return deferredInstall !== null;
}

export interface AppState {
  // ---- global ----
  ready: boolean;
  screen: Screen;
  projects: ProjectMeta[];
  exports: ExportItem[];
  toasts: Toast[];
  canInstall: boolean;
  installApp: () => Promise<void>;

  // ---- editor ----
  project: Project | null;
  selectedClipId: string | null;
  playing: boolean;
  loop: boolean;
  zoom: number; // px per second; 0 => fit
  tab: TabKey | null; // tool sheet open
  sheet: 'media' | 'export' | 'project' | null;
  importing: boolean;
  exportState: { active: boolean; progress: number; label: string; error?: string };

  // ---- history ----
  historyPast: Project[];
  historyFuture: Project[];

  /** preview composition guides (not part of the project / export) */
  guides: 'none' | 'thirds' | 'safe';
  setGuides: (g: 'none' | 'thirds' | 'safe') => void;
  /** device vibration feedback */
  haptics: boolean;
  setHaptics: (b: boolean) => void;
  /** recently imported assets for quick re-add */
  library: Asset[];

  // ---- actions ----
  init: () => Promise<void>;
  refreshLibrary: () => Promise<void>;
  toast: (msg: string, kind?: Toast['kind']) => void;
  dismissToast: (id: string) => void;

  newProject: () => void;
  openProject: (id: string) => Promise<void>;
  backHome: () => Promise<void>;
  deleteProject: (id: string) => Promise<void>;
  renameProject: (id: string, name: string) => Promise<void>;
  duplicateProject: (id: string) => Promise<void>;
  setProjectName: (name: string) => void;

  importFiles: (files: FileList | File[]) => Promise<void>;
  selectClip: (id: string | null) => void;
  setPlayingUi: (b: boolean) => void;
  toggleLoop: () => void;
  seek: (t: number) => void;
  setZoom: (z: number) => void;
  zoomBy: (factor: number, current: number) => void;
  openTab: (t: TabKey | null) => void;
  openSheet: (s: 'media' | 'export' | 'project' | null) => void;

  splitSelected: () => void;
  deleteSelected: () => void;
  moveClip: (clipId: string, newStart: number) => void;
  trimClip: (
    clipId: string,
    edge: 'start' | 'end',
    orig: { start: number; in: number; out: number; len: number },
    deltaSec: number
  ) => void;
  dragBegin: () => void;
  dragEnd: (clipId?: string) => void;

  setSpeed: (v: number) => void;
  setFilterPreset: (key: string) => void;
  setFilterIntensity: (v: number) => void;
  setFilterAdjust: (key: string, value: number) => void;
  clearFilter: () => void;
  rotate90: () => void;
  flip: (axis: 'h' | 'v') => void;
  resetTransform: () => void;
  setVolume: (v: number) => void;
  setMuted: (b: boolean) => void;
  setFadeIn: (v: number) => void;
  setFadeOut: (v: number) => void;
  setTransition: (type: import('../lib/types').TransitionType, duration?: number) => void;

  setMotion: (type: MotionType) => void;
  toggleClipFx: (key: string) => void;
  setFxAmount: (key: string, v: number) => void;
  clearClipFx: () => void;
  setVoiceFx: (fx: VoiceFx) => void;

  setOpacity: (v: number) => void;
  setBlend: (mode: BlendMode) => void;
  setEq: (patch: { bass?: number; treble?: number }) => void;
  setReframe: (patch: { zoom?: number; panX?: number; panY?: number }) => void;
  addCustomFilter: (name: string, params: FilterParams) => void;
  applyCustomFilter: (id: string) => void;
  deleteCustomFilter: (id: string) => void;

  addText: () => void;
  updateSelectedText: (patch: Partial<Pick<TextClip, 'text' | 'x' | 'y' | 'len' | 'anim'>> & { style?: Partial<TextStyle> }) => void;
  addSticker: (emoji: string) => void;
  updateSelectedSticker: (
    patch: Partial<Pick<StickerClip, 'emoji' | 'size' | 'x' | 'y' | 'rotation' | 'len' | 'anim' | 'opacity'>>
  ) => void;

  createDemoProject: () => Promise<void>;
  duplicateSelected: () => void;
  splitAllAtPlayhead: () => void;
  freezeFrame: () => void;
  applyFilterToAll: () => void;
  applySpeedToAll: () => void;
  applyMotionFxToAll: () => void;
  resetClipCustom: () => void;
  toggleTrackMute: (trackId: string) => void;
  toggleTrackLock: (trackId: string) => void;
  addAssetToTimeline: (assetId: string) => void;
  setCoverFromFrame: () => Promise<void>;
  resetGlobalEffects: () => void;

  setRatio: (key: RatioKey) => void;
  setBg: (type: 'fill' | 'blur' | 'color', color?: string) => void;
  setEffect: (key: 'vignette' | 'grain' | 'shake' | 'glow', v: number) => void;

  undo: () => void;
  redo: () => void;

  saveExport: (item: ExportItem, blob: Blob) => Promise<void>;
  deleteExport: (id: string) => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export const useApp = create<AppState>()(
  immer((set, get) => ({
    ready: false,
    screen: 'home',
    projects: [],
    exports: [],
    toasts: [],
    canInstall: false,

    async installApp() {
      try {
        if (deferredInstall) {
          const res = await deferredInstall.prompt();
          if (res?.outcome === 'accepted') {
            deferredInstall = null;
            useApp.setState({ canInstall: false });
          }
        }
      } catch {
        /* ignore */
      }
    },

    project: null,
    selectedClipId: null,
    playing: false,
    loop: false,
    zoom: 0,
    tab: null,
    sheet: null,
    importing: false,
    exportState: { active: false, progress: 0, label: '' },

    historyPast: [],
    historyFuture: [],

    guides: 'none',
    haptics: true,
    library: [],

    // ---------------- global ----------------

    async init() {
      try {
        const hapticsRaw = localStorage.getItem('editit-haptics');
        const haptics = hapticsRaw === null ? true : hapticsRaw === '1';
        setHapticsEnabled(haptics);
        const metas = await db.getMetas();
        const exports = await db.getAllExports();
        let library: Asset[] = [];
        try {
          library = (await db.getAllAssets()).slice(0, 24);
        } catch {
          /* ignore */
        }
        set({ projects: metas, exports, ready: true, haptics, library });
      } catch {
        set({ ready: true });
      }
    },

    async refreshLibrary() {
      try {
        const [metas, exports] = await Promise.all([db.getMetas(), db.getAllExports()]);
        set({ projects: metas, exports });
      } catch {
        /* ignore */
      }
    },

    toast(msg, kind = 'info') {
      const id = uid('t');
      set((s) => {
        s.toasts.push({ id, msg, kind });
      });
      setTimeout(() => get().dismissToast(id), 2800);
    },

    dismissToast(id) {
      set((s) => {
        s.toasts = s.toasts.filter((t) => t.id !== id);
      });
    },

    // ---------------- project lifecycle ----------------

    newProject() {
      const p = emptyProject('Untitled project');
      set((s) => {
        s.project = p;
        s.screen = 'editor';
        s.selectedClipId = null;
        s.historyPast = [];
        s.historyFuture = [];
        s.tab = null;
        s.sheet = 'media';
        s.zoom = 0;
      });
      engine.project = p;
      playback.reset();
      scheduleSave(get);
    },

    async openProject(id) {
      try {
        if (isExporting()) {
          get().toast('Finish or cancel the export first', 'info');
          return;
        }
        const raw = await db.getProject(id);
        if (!raw) {
          get().toast('Project not found', 'error');
          return;
        }
        const p = normalizeProject(raw);
        engine.releaseAll();
        await engine.loadProjectAssets(p);
        set((s) => {
          s.project = p;
          s.screen = 'editor';
          s.selectedClipId = null;
          s.historyPast = [];
          s.historyFuture = [];
          s.tab = null;
          s.sheet = null;
          s.zoom = 0;
        });
        engine.project = p;
        playback.reset();
        playback.setTimeSilent(0);
        queueThumbs(get);
        set({ ready: true });
      } catch (e) {
        get().toast('Could not open project', 'error');
        console.error(e);
      }
    },

    async backHome() {
      if (isExporting()) {
        get().toast('Export in progress — cancel it first', 'info');
        return;
      }
      playback.pause();
      await saveNow(get);
      engine.releaseAll();
      engine.project = null;
      set((s) => {
        s.screen = 'home';
        s.project = null;
        s.selectedClipId = null;
        s.tab = null;
        s.sheet = null;
      });
      await get().refreshLibrary();
    },

    async deleteProject(id) {
      try {
        const others = await db.getAllProjectIds();
        const keep = new Set<string>();
        for (const oid of others) {
          if (oid === id) continue;
          const op = await db.getProject(oid);
          if (op) for (const aid of collectAssetIds(op)) keep.add(aid);
        }
        await db.deleteProject(id, keep);
        get().toast('Project deleted', 'ok');
        await get().refreshLibrary();
      } catch {
        get().toast('Could not delete project', 'error');
      }
    },

    async renameProject(id, name) {
      try {
        const metas = await db.getMetas();
        const meta = metas.find((m) => m.id === id);
        if (meta) {
          meta.name = name || 'Untitled project';
          meta.updatedAt = Date.now();
          await db.putMeta(meta);
        }
        const p = await db.getProject(id);
        if (p) {
          p.name = meta?.name ?? name;
          await db.putProject(p);
        }
        if (get().project?.id === id) {
          set((s) => {
            if (s.project) s.project.name = meta?.name ?? name;
          });
        }
        await get().refreshLibrary();
      } catch {
        get().toast('Rename failed', 'error');
      }
    },

    async duplicateProject(id) {
      try {
        const raw = await db.getProject(id);
        if (!raw) return;
        const p = deepClone(raw);
        p.id = uid('prj');
        p.name = `${raw.name} copy`;
        p.createdAt = Date.now();
        p.updatedAt = Date.now();
        await db.putProject(p);
        await get().refreshLibrary();
        get().toast('Project duplicated', 'ok');
      } catch {
        get().toast('Duplicate failed', 'error');
      }
    },

    setProjectName(name) {
      commit(get, set, (p) => {
        p.name = name;
      }, { history: false });
    },

    // ---------------- import ----------------

    async importFiles(fileList) {
      const files = Array.from(fileList).slice(0, 30);
      if (files.length === 0) return;
      if (!get().project) {
        get().toast('Open a project first', 'error');
        return;
      }
      set({ importing: true });
      const addedIds: string[] = [];
      let ok = 0;
      for (const file of files) {
        try {
          const kind = kindOf(file);
          if (!kind) {
            get().toast(`Unsupported file: ${file.name}`, 'error');
            continue;
          }
          const assetId = uid('ast');
          const asset: Asset = {
            id: assetId,
            kind,
            name: baseName(file.name) || 'media',
            mime: file.type || kind,
            size: file.size,
            duration: 0,
            width: 0,
            height: 0,
            createdAt: Date.now(),
          };
          if (kind === 'video') {
            const info = await probeVideo(file);
            asset.duration = info.duration;
            asset.width = info.width;
            asset.height = info.height;
          } else if (kind === 'image') {
            const info = await probeImage(file);
            asset.width = info.width;
            asset.height = info.height;
          } else {
            const info = await probeAudio(file);
            asset.duration = info.duration;
          }
          if (kind !== 'image' && !(asset.duration > 0)) {
            get().toast(`Could not read ${file.name}`, 'error');
            continue;
          }
          await db.putBlob(assetId, file);
          await db.putAsset(asset);
          const url = URL.createObjectURL(file);
          engine.registerAsset(asset, url);

          const clipId = uid('clip');
          addedIds.push(clipId);
          ok++;

          if (kind === 'audio') {
            commit(get, set, (p) => {
              const trk = ensureTrack(p, 'audio');
              let end = 0;
              for (const c of trk.clips) end = Math.max(end, clipEnd(c));
              trk.clips.push({
                id: clipId,
                kind: 'audio',
                assetId,
                start: end,
                in: 0,
                out: Math.max(0.1, asset.duration),
                volume: 1,
                muted: false,
              });
            });
            engine.generateWaveform(assetId).then((w) => {
              if (w) {
                const a = engine.getAsset(assetId);
                if (a) void db.putAsset(a);
                playback.renderOnce();
              }
            });
          } else {
            commit(get, set, (p) => {
              const trk = ensureTrack(p, 'video');
              let end = 0;
              for (const c of trk.clips) end = Math.max(end, clipEnd(c));
              const clip: MediaClip = {
                id: clipId,
                kind,
                assetId,
                start: end,
                in: 0,
                out: kind === 'video' ? Math.max(0.1, asset.duration - 0.02) : 3,
                speed: 1,
                volume: kind === 'video' ? 1 : 0,
                muted: kind !== 'video',
                filter: { preset: 'none', intensity: 0, params: {} },
                transform: { rotate: 0, flipH: false, flipV: false },
              };
              trk.clips.push(clip);
              reflowVideoTrack(p);
              if (kind === 'video' && !p.origW && asset.width > 0) {
                p.origW = asset.width;
                p.origH = asset.height;
              }
            });
            if (kind === 'image') {
              void (async () => {
                const poster = await imagePoster(url);
                if (poster) {
                  asset.poster = poster;
                  void db.putAsset(asset);
                }
              })();
            }
            if (kind === 'video') {
              void (async () => {
                const poster = await engine.generatePoster(assetId);
                const a = engine.getAsset(assetId);
                if (a) void db.putAsset(a);
                if (poster) playback.renderOnce();
                const fc = engine.project ? findClip(engine.project, clipId) : null;
                if (fc && fc.kind === 'video') {
                  const thumbs = await engine.generateThumbs(fc as MediaClip, 8);
                  if (thumbs.length) {
                    commit(get, set, (p) => {
                      const c = p.tracks
                        .flatMap((t) => t.clips)
                        .find((x) => x.id === clipId) as MediaClip | undefined;
                      if (c) c.thumbs = thumbs;
                    }, { history: false });
                  }
                }
              })();
            }
          }
        } catch (e) {
          console.error(e);
          get().toast(`Could not import ${file.name}`, 'error');
        }
      }
      set({ importing: false });
      try {
        set({ library: (await db.getAllAssets()).slice(0, 24) });
      } catch {
        /* ignore */
      }
      if (ok > 0) {
        const last = addedIds[addedIds.length - 1];
        set({ selectedClipId: last, sheet: null });
        get().toast(`${ok} clip${ok > 1 ? 's' : ''} added`, 'ok');
        vibrate(10);
      }
    },

    // ---------------- editor ui ----------------

    selectClip(id) {
      set({ selectedClipId: id });
      if (!id) return;
      const p = get().project;
      if (!p) return;
      const c = findClip(p, id);
      if (c && (c.kind === 'text' || c.kind === 'sticker')) {
        const end = c.start + clipLen(c);
        if (playback.time < c.start - 0.01 || playback.time > end + 0.01) {
          playback.seek(Math.min(c.start + 0.05, Math.max(0, playback.duration() - 0.01)));
        }
      }
    },

    setPlayingUi(b) {
      set({ playing: b });
    },

    toggleLoop() {
      const v = !get().loop;
      playback.setLoop(v);
      set({ loop: v });
    },

    seek(t) {
      playback.seek(t);
    },

    setZoom(z) {
      set({ zoom: z });
    },

    zoomBy(factor, current) {
      set({ zoom: clamp(current * factor, 3, 900) });
    },

    openTab(t) {
      set({ tab: t, sheet: t ? null : get().sheet });
    },

    openSheet(s) {
      set({ sheet: s, tab: s ? null : get().tab });
    },

    // ---------------- clip ops ----------------

    splitSelected() {
      const st = get();
      const p = st.project;
      const id = st.selectedClipId;
      if (!p || !id) return;
      const target = findClip(p, id);
      if (!target) return;
      const t = playback.time;
      const start = target.start;
      const len = clipLen(target);
      if (t <= start + 0.06 || t >= start + len - 0.06) {
        get().toast('Move the playhead inside the clip to split', 'info');
        return;
      }
      let newId: string | null = null;
      commit(get, set, (d) => {
        let track: Track | null = null;
        let idx = -1;
        for (const tr of d.tracks) {
          const i = tr.clips.findIndex((c) => c.id === id);
          if (i >= 0) {
            track = tr;
            idx = i;
            break;
          }
        }
        if (!track || idx < 0) return;
        const trk = track as Track;
        const c = trk.clips[idx];
        const cLen = clipLen(c);
        const frac = (t - c.start) / cLen;
        if (c.kind === 'audio') {
          const a = c as AudioClip;
          const oldOut = a.out;
          const newIn = a.in + frac * (oldOut - a.in);
          a.out = newIn;
          const b: AudioClip = {
            id: uid('clip'),
            kind: 'audio',
            assetId: a.assetId,
            start: t,
            in: newIn,
            out: oldOut,
            volume: a.volume,
            muted: a.muted,
          };
          trk.clips.splice(idx + 1, 0, b);
          newId = b.id;
        } else if (c.kind === 'video' || c.kind === 'image') {
          const v = c as MediaClip;
          const oldOut = v.out;
          const newIn = v.in + frac * (oldOut - v.in);
          v.out = newIn;
          v.thumbs = undefined;
          const b: MediaClip = {
            id: uid('clip'),
            kind: v.kind,
            assetId: v.assetId,
            start: t,
            in: newIn,
            out: oldOut,
            speed: v.speed,
            volume: v.volume,
            muted: v.muted,
            filter: v.filter
              ? { preset: v.filter.preset, intensity: v.filter.intensity, params: { ...v.filter.params } }
              : undefined,
            transform: v.transform ? { ...v.transform } : undefined,
            fadeIn: v.fadeIn,
            fadeOut: v.fadeOut,
            transition: undefined,
          };
          trk.clips.splice(idx + 1, 0, b);
          newId = b.id;
        } else {
          const tc = c as TextClip | StickerClip;
          const styleCopy = tc.kind === 'text' ? { ...(tc as TextClip).style } : undefined;
          tc.len = t - c.start;
          const restLen = cLen - tc.len;
          const b = {
            ...(tc.kind === 'text'
              ? ({
                  id: uid('clip'),
                  kind: 'text',
                  text: (tc as TextClip).text,
                  start: t,
                  len: restLen,
                  x: (tc as TextClip).x,
                  y: (tc as TextClip).y,
                  volume: 1,
                  muted: false,
                  style: styleCopy,
                  anim: (tc as TextClip).anim,
                } as TextClip)
              : ({
                  id: uid('clip'),
                  kind: 'sticker',
                  emoji: (tc as StickerClip).emoji,
                  start: t,
                  len: restLen,
                  x: (tc as StickerClip).x,
                  y: (tc as StickerClip).y,
                  size: (tc as StickerClip).size,
                  rotation: (tc as StickerClip).rotation,
                  volume: 1,
                  muted: false,
                } as StickerClip)),
          };
          trk.clips.splice(idx + 1, 0, b);
          newId = b.id;
        }
        if (trk.kind === 'video') reflowVideoTrack(d);
      });
      vibrate(12);
      if (newId) set({ selectedClipId: newId });
    },

    deleteSelected() {
      const id = get().selectedClipId;
      if (!id) return;
      commit(get, set, (p) => {
        for (const tr of p.tracks) {
          const i = tr.clips.findIndex((c) => c.id === id);
          if (i >= 0) {
            tr.clips.splice(i, 1);
            break;
          }
        }
        reflowVideoTrack(p);
      });
      engine.releaseClip(id);
      set({ selectedClipId: null, tab: null });
      vibrate(12);
    },

    moveClip(clipId, newStart) {
      commit(get, set, (p) => {
        for (const tr of p.tracks) {
          const i = tr.clips.findIndex((c) => c.id === clipId);
          if (i >= 0) {
            tr.clips[i].start = Math.max(0, newStart);
            break;
          }
        }
        reflowVideoTrack(p);
      }, { history: false });
    },

    trimClip(clipId, edge, orig, deltaSec) {
      commit(get, set, (p) => {
        let found: Clip | null = null;
        let track: Track | null = null;
        for (const tr of p.tracks) {
          const c = tr.clips.find((x) => x.id === clipId);
          if (c) {
            found = c;
            track = tr;
            break;
          }
        }
        if (!found || !track) return;
        const c = found;
        if (c.kind === 'video' || c.kind === 'image' || c.kind === 'audio') {
          const mc = c as MediaClip | AudioClip;
          const speed = mc.kind === 'video' ? mc.speed : 1;
          const asset = engine.getAsset(mc.assetId);
          if (edge === 'end') {
            let newOut = orig.out + deltaSec * speed;
            if (mc.kind === 'video' && asset && asset.duration > 0) {
              newOut = clamp(newOut, mc.in + 0.1, asset.duration);
            } else if (mc.kind === 'image') {
              newOut = Math.max(orig.in + 0.2, newOut);
            } else if (asset && asset.duration > 0) {
              newOut = clamp(newOut, mc.in + 0.1, asset.duration);
            }
            mc.out = newOut;
          } else {
            let dt = deltaSec;
            const minIn = -orig.in / Math.max(0.0625, speed);
            dt = Math.max(dt, minIn);
            const newLen = orig.len - dt;
            if (newLen < 0.12) return;
            mc.in = orig.in + dt * speed;
            mc.out = mc.in + newLen * speed;
            c.start = orig.start + dt;
          }
          if (track.kind === 'video') reflowVideoTrack(p);
        } else {
          const tc = c as TextClip | StickerClip;
          if (edge === 'end') {
            tc.len = clamp(orig.len + deltaSec, 0.3, 900);
          } else {
            const dt = clamp(deltaSec, -(orig.len - 0.3), orig.len - 0.3);
            tc.len = orig.len - dt;
            tc.start = Math.max(0, orig.start + dt);
          }
        }
      }, { history: false });
    },

    dragBegin() {
      const prev = get().project;
      if (!prev) return;
      set((s) => {
        s.historyPast = [...s.historyPast.slice(-49), deepClone(prev)];
        s.historyFuture = [];
      });
    },

    dragEnd(clipId) {
      scheduleSave(get);
      if (clipId) {
        const p = get().project;
        if (!p) return;
        const c = findClip(p, clipId);
        if (c && c.kind === 'video') {
          void (async () => {
            const thumbs = await engine.generateThumbs(c as MediaClip, 8);
            if (thumbs.length) {
              commit(get, set, (pr) => {
                const cc = pr.tracks.flatMap((t) => t.clips).find((x) => x.id === clipId) as MediaClip | undefined;
                if (cc) cc.thumbs = thumbs;
              }, { history: false });
            }
          })();
        }
      }
    },

    // ---------------- clip properties ----------------

    setSpeed(v) {
      const id = get().selectedClipId;
      if (!id) return;
      commit(get, set, (p) => {
        const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
        if (!c) return;
        if (c.kind === 'video' || c.kind === 'image') {
          (c as MediaClip).speed = clamp(v, 0.1, 5);
          reflowVideoTrack(p);
        }
      }, { history: false });
    },

    setFilterPreset(key) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        const mc = c as MediaClip;
        const cur = mc.filter ?? { preset: 'none', intensity: 0, params: {} };
        mc.filter = {
          preset: key,
          intensity: key === 'none' ? 0 : cur.intensity > 0 ? cur.intensity : 0.85,
          params: key === cur.preset ? cur.params : {},
        };
      });
    },

    setFilterIntensity(v) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        const mc = c as MediaClip;
        if (!mc.filter) mc.filter = { preset: 'vivid', intensity: 0, params: {} };
        mc.filter.intensity = clamp(v, 0, 1);
        if (mc.filter.intensity > 0 && mc.filter.preset === 'none') mc.filter.preset = 'vivid';
      }, { history: false });
    },

    setFilterAdjust(key, value) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        const mc = c as MediaClip;
        if (!mc.filter) mc.filter = { preset: 'none', intensity: 0, params: {} };
        mc.filter.params = { ...mc.filter.params, [key]: value };
      }, { history: false });
    },

    clearFilter() {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        (c as MediaClip).filter = { preset: 'none', intensity: 0, params: {} };
      });
    },

    rotate90() {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        const mc = c as MediaClip;
        if (!mc.transform) mc.transform = { rotate: 0, flipH: false, flipV: false };
        mc.transform.rotate = (((mc.transform.rotate + 90) % 360) as 0 | 90 | 180 | 270);
      });
    },

    flip(axis) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        const mc = c as MediaClip;
        if (!mc.transform) mc.transform = { rotate: 0, flipH: false, flipV: false };
        if (axis === 'h') mc.transform.flipH = !mc.transform.flipH;
        else mc.transform.flipV = !mc.transform.flipV;
      });
    },

    resetTransform() {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        (c as MediaClip).transform = { rotate: 0, flipH: false, flipV: false };
      });
    },

    setVolume(v) {
      modifySelected(get, set, (c) => {
        c.volume = clamp(v, 0, 2);
      }, { history: false });
    },

    setMuted(b) {
      modifySelected(get, set, (c) => {
        c.muted = b;
      });
    },

    setFadeIn(v) {
      modifySelected(get, set, (c) => {
        if (c.kind === 'video' || c.kind === 'audio') (c as MediaClip | AudioClip).fadeIn = clamp(v, 0, 5);
      }, { history: false });
    },

    setFadeOut(v) {
      modifySelected(get, set, (c) => {
        if (c.kind === 'video' || c.kind === 'audio') (c as MediaClip | AudioClip).fadeOut = clamp(v, 0, 5);
      }, { history: false });
    },

    setTransition(type, duration) {
      const id = get().selectedClipId;
      if (!id) return;
      commit(
        get,
        set,
        (p) => {
          for (const tr of p.tracks) {
            const i = tr.clips.findIndex((x) => x.id === id);
            if (i < 0) continue;
            if (tr.kind !== 'video' || i === 0) return;
            const c = tr.clips[i] as MediaClip;
            if (type === 'none') {
              c.transition = undefined;
            } else {
              const prevLen = clipLen(tr.clips[i - 1]);
              const myLen = clipLen(c);
              const maxD = Math.max(0.1, Math.min(prevLen * 0.9, myLen * 0.9));
              const d = clamp(duration ?? c.transition?.duration ?? 0.5, 0.1, maxD);
              c.transition = { type, duration: d };
            }
            reflowVideoTrack(p);
            return;
          }
        },
        { history: false }
      );
    },

    setMotion(type) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        (c as MediaClip).motion = type === 'none' ? undefined : type;
      });
    },

    toggleClipFx(key) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        const mc = c as MediaClip;
        const fx = mc.fx ?? [];
        const i = fx.findIndex((f) => f.key === key);
        if (i >= 0) {
          fx.splice(i, 1);
        } else {
          fx.push({ key, amount: 0.7 });
        }
        mc.fx = fx.length ? fx : undefined;
      });
      vibrate(8);
    },

    setFxAmount(key, v) {
      modifySelected(
        get,
        set,
        (c) => {
          if (c.kind !== 'video' && c.kind !== 'image') return;
          const mc = c as MediaClip;
          const fx = mc.fx ?? [];
          const f = fx.find((x) => x.key === key);
          if (f) f.amount = clamp(v, 0, 1);
          mc.fx = fx.length ? fx : undefined;
        },
        { history: false }
      );
    },

    clearClipFx() {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        (c as MediaClip).fx = undefined;
      });
    },

    setVoiceFx(fx) {
      modifySelected(get, set, (c) => {
        if (c.kind === 'video' || c.kind === 'image' || c.kind === 'audio') {
          (c as MediaClip | AudioClip).voiceFx = fx === 'none' ? undefined : fx;
        }
      });
    },

    setOpacity(v) {
      modifySelected(
        get,
        set,
        (c) => {
          const vv = clamp(v, 0, 1);
          const store = vv >= 0.999 ? undefined : vv;
          if (c.kind === 'video' || c.kind === 'image') (c as MediaClip).opacity = store;
          else if (c.kind === 'sticker') (c as StickerClip).opacity = store;
          else if (c.kind === 'text') {
            const tc = c as TextClip;
            tc.style = { ...tc.style, opacity: store };
          }
        },
        { history: false }
      );
    },

    setBlend(mode) {
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        (c as MediaClip).blend = mode === 'normal' ? undefined : mode;
      });
    },

    setEq(patch) {
      modifySelected(
        get,
        set,
        (c) => {
          if (c.kind !== 'video' && c.kind !== 'image' && c.kind !== 'audio') return;
          const mc = c as MediaClip | AudioClip;
          if (patch.bass !== undefined) mc.bass = clamp(patch.bass, 0, 1);
          if (patch.treble !== undefined) mc.treble = clamp(patch.treble, 0, 1);
          if ((mc.bass ?? 0) <= 0.001 && (mc.treble ?? 0) <= 0.001) {
            mc.bass = undefined;
            mc.treble = undefined;
          }
        },
        { history: false }
      );
    },

    setReframe(patch) {
      modifySelected(
        get,
        set,
        (c) => {
          if (c.kind !== 'video' && c.kind !== 'image') return;
          const mc = c as MediaClip;
          if (patch.zoom !== undefined) mc.zoom = clamp(patch.zoom, 0.5, 4);
          if (patch.panX !== undefined) mc.panX = clamp(patch.panX, -0.5, 0.5);
          if (patch.panY !== undefined) mc.panY = clamp(patch.panY, -0.5, 0.5);
          if ((mc.zoom ?? 1) <= 1.001 && Math.abs(mc.panX ?? 0) < 0.001 && Math.abs(mc.panY ?? 0) < 0.001) {
            mc.zoom = undefined;
            mc.panX = undefined;
            mc.panY = undefined;
          }
        },
        { history: false }
      );
    },

    addCustomFilter(name, params) {
      commit(get, set, (p) => {
        if (!p.customFilters) p.customFilters = [];
        const cf: CustomFilter = {
          id: uid('cfx'),
          name: (name.trim() || `Custom ${p.customFilters.length + 1}`).slice(0, 24),
          params: { ...params },
        };
        p.customFilters.push(cf);
      });
    },

    applyCustomFilter(id) {
      const p0 = get().project;
      const cf = p0?.customFilters?.find((f) => f.id === id);
      if (!cf) return;
      modifySelected(get, set, (c) => {
        if (c.kind !== 'video' && c.kind !== 'image') return;
        (c as MediaClip).filter = { preset: 'custom', intensity: 1, params: { ...cf.params } };
      });
      vibrate(8);
    },

    deleteCustomFilter(id) {
      const p0 = get().project;
      const usedBy = p0?.tracks
        .flatMap((t) => t.clips)
        .some((c) => (c.kind === 'video' || c.kind === 'image') && (c as MediaClip).filter?.preset === 'custom' &&
          JSON.stringify((c as MediaClip).filter?.params) ===
            JSON.stringify(p0?.customFilters?.find((f) => f.id === id)?.params ?? {}));
      commit(get, set, (p) => {
        p.customFilters = (p.customFilters ?? []).filter((f) => f.id !== id);
        if (usedBy) {
          for (const tr of p.tracks)
            for (const c of tr.clips)
              if ((c.kind === 'video' || c.kind === 'image') && (c as MediaClip).filter?.preset === 'custom') {
                (c as MediaClip).filter = { preset: 'none', intensity: 0, params: {} };
              }
        }
      });
    },

    addText() {
      const p = get().project;
      if (!p) return;
      const start = Math.max(0, Math.min(playback.time, Math.max(0, projectDuration(p))));
      const id = uid('clip');
      commit(get, set, (d) => {
        const trk = ensureTrack(d, 'text');
        trk.clips.push({
          id,
          kind: 'text',
          text: 'Your text',
          start,
          len: 2.5,
          x: 0,
          y: -0.3,
          volume: 1,
          muted: false,
          style: { ...DEFAULT_TEXT_STYLE },
          anim: 'rise',
        });
      });
      set({ selectedClipId: id, tab: 'text' });
      playback.seek(Math.min(start + 0.1, Math.max(0, playback.duration() - 0.01)));
    },

    updateSelectedText(patch) {
      const id = get().selectedClipId;
      if (!id) return;
      commit(get, set, (p) => {
        const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
        if (!c || c.kind !== 'text') return;
        const tc = c as TextClip;
        if (patch.text !== undefined) tc.text = patch.text;
        if (patch.x !== undefined) tc.x = clamp(patch.x, -1, 1);
        if (patch.y !== undefined) tc.y = clamp(patch.y, -1, 1);
        if (patch.len !== undefined) tc.len = clamp(patch.len, 0.3, 900);
        if (patch.anim !== undefined) tc.anim = patch.anim;
        if (patch.style) {
          tc.style = { ...tc.style, ...patch.style };
          tc.style.opacity = clamp(tc.style.opacity ?? 1, 0, 1);
          tc.style.rotation = clamp(tc.style.rotation ?? 0, -180, 180);
          tc.style.letterSpacing = clamp(tc.style.letterSpacing ?? 0, 0, 1);
          tc.style.lineHeight = clamp(tc.style.lineHeight ?? 1.28, 1, 2.2);
        }
      }, { history: false });
    },

    addSticker(emoji) {
      const p = get().project;
      if (!p) return;
      const start = Math.max(0, Math.min(playback.time, Math.max(0, projectDuration(p))));
      const id = uid('clip');
      commit(get, set, (d) => {
        const trk = ensureTrack(d, 'sticker');
        trk.clips.push({
          id,
          kind: 'sticker',
          emoji,
          start,
          len: 2.5,
          x: 0,
          y: 0,
          size: 16,
          rotation: 0,
          volume: 1,
          muted: false,
        });
      });
      set({ selectedClipId: id });
      vibrate(8);
      playback.seek(Math.min(start + 0.1, Math.max(0, playback.duration() - 0.01)));
    },

    updateSelectedSticker(patch) {
      const id = get().selectedClipId;
      if (!id) return;
      commit(get, set, (p) => {
        const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
        if (!c || c.kind !== 'sticker') return;
        const sc = c as StickerClip;
        if (patch.emoji !== undefined) sc.emoji = patch.emoji;
        if (patch.size !== undefined) sc.size = clamp(patch.size, 4, 60);
        if (patch.x !== undefined) sc.x = clamp(patch.x, -1, 1);
        if (patch.y !== undefined) sc.y = clamp(patch.y, -1, 1);
        if (patch.rotation !== undefined) sc.rotation = patch.rotation;
        if (patch.len !== undefined) sc.len = clamp(patch.len, 0.3, 900);
        if (patch.anim !== undefined) sc.anim = patch.anim === 'none' ? undefined : patch.anim;
        if (patch.opacity !== undefined) sc.opacity = clamp(patch.opacity, 0, 1) >= 0.999 ? undefined : clamp(patch.opacity, 0, 1);
      }, { history: false });
    },

    setGuides(g) {
      set({ guides: g });
    },

    setHaptics(b) {
      setHapticsEnabled(b);
      set({ haptics: b });
      try {
        localStorage.setItem('editit-haptics', b ? '1' : '0');
      } catch {
        /* ignore */
      }
      if (b) vibrate(10);
    },

    async createDemoProject() {
      if (get().importing) return;
      get().newProject();
      set((s) => {
        s.sheet = null;
        if (s.project) s.project.name = 'Demo project';
      });
      get().toast('Making your demo — video, music & art…', 'info');
      try {
        const media = await generateDemoMedia();
        await get().importFiles([media.video, media.still, media.music]);
        commit(get, set, (p) => {
          const vt = p.tracks.find((t) => t.kind === 'video');
          if (vt) {
            const clips = vt.clips.filter((c) => c.kind === 'video' || c.kind === 'image') as MediaClip[];
            if (clips.length >= 2) {
              const [c0, c1] = clips;
              c0.motion = 'kenBurns';
              c0.fx = [
                { key: 'sparkle', amount: 0.7 },
                { key: 'lightLeak', amount: 0.5 },
              ];
              c0.filter = { preset: 'vivid', intensity: 0.8, params: {} };
              c1.filter = { preset: 'cinema', intensity: 0.75, params: {} };
              c1.transition = { type: 'glitch', duration: 0.5 };
              if (c1.kind === 'image') c1.out = 4;
            }
          }
          const trk = ensureTrack(p, 'text');
          trk.clips.push({
            id: uid('clip'),
            kind: 'text',
            text: 'Demo Mode ✨',
            start: 0.5,
            len: 3.2,
            x: 0,
            y: -0.55,
            volume: 1,
            muted: false,
            style: { ...DEFAULT_TEXT_STYLE, color: '#19E5A0' },
            anim: 'pop',
          });
          const strk = ensureTrack(p, 'sticker');
          strk.clips.push({
            id: uid('clip'),
            kind: 'sticker',
            emoji: '🎬',
            start: 1.4,
            len: 3.5,
            x: 0.55,
            y: 0.45,
            size: 14,
            rotation: -12,
            volume: 1,
            muted: false,
            anim: 'float',
          });
          p.effects = { vignette: 0.35, grain: 0.15, shake: 0, glow: 0.2 };
        });
        get().toast('Demo ready 🎉 Press play!', 'ok');
        vibrate(12);
      } catch (e) {
        get().toast(`Demo failed: ${e instanceof Error ? e.message : 'browser not supported'}`, 'error');
      }
    },

    duplicateSelected() {
      const st = get();
      const c = st.selectedClipId && st.project ? findClip(st.project, st.selectedClipId) : null;
      if (!c) return;
      let newId: string | null = null;
      commit(get, set, (d) => {
        const copy = deepClone(c);
        copy.id = uid('clip');
        newId = copy.id;
        copy.start = clipEnd(c);
        if (c.kind === 'audio') {
          const trk = ensureTrack(d, 'audio');
          trk.clips.push(copy);
        } else if (c.kind === 'video' || c.kind === 'image') {
          const trk = ensureTrack(d, 'video');
          trk.clips.push(copy);
          reflowVideoTrack(d);
        } else {
          const trk = ensureTrack(d, c.kind);
          trk.clips.push(copy);
        }
      });
      if (newId) {
        const nid = newId;
        set({ selectedClipId: nid });
      }
      vibrate(8);
      get().toast('Clip duplicated', 'ok');
    },

    splitAllAtPlayhead() {
      const st = get();
      if (!st.project) return;
      const t = playback.time;
      let count = 0;
      commit(get, set, (d) => {
        for (const trk of d.tracks) {
          const sorted = [...trk.clips].sort((a, b) => a.start - b.start);
          for (const c of sorted) {
            const cLen = clipLen(c);
            if (t <= c.start + 0.06 || t >= c.start + cLen - 0.06) continue;
            const frac = (t - c.start) / cLen;
            if (c.kind === 'audio') {
              const a = c as AudioClip;
              const oldOut = a.out;
              const newIn = a.in + frac * (oldOut - a.in);
              a.out = newIn;
              const b: AudioClip = {
                id: uid('clip'), kind: 'audio', assetId: a.assetId, start: t,
                in: newIn, out: oldOut, volume: a.volume, muted: a.muted,
                fadeIn: a.fadeIn, fadeOut: a.fadeOut, voiceFx: a.voiceFx, bass: a.bass, treble: a.treble,
              };
              trk.clips.push(b);
              count++;
            } else if (c.kind === 'video' || c.kind === 'image') {
              const v = c as MediaClip;
              const oldOut = v.out;
              const newIn = v.in + frac * (oldOut - v.in);
              v.out = newIn;
              v.thumbs = undefined;
              const b: MediaClip = {
                id: uid('clip'), kind: v.kind, assetId: v.assetId, start: t,
                in: newIn, out: oldOut, speed: v.speed, volume: v.volume, muted: v.muted,
                filter: v.filter ? { preset: v.filter.preset, intensity: v.filter.intensity, params: { ...v.filter.params } } : undefined,
                transform: v.transform ? { ...v.transform } : undefined,
                fadeIn: v.fadeIn, fadeOut: v.fadeOut, transition: undefined,
                motion: v.motion, fx: v.fx ? v.fx.map((f) => ({ ...f })) : undefined, voiceFx: v.voiceFx,
                opacity: v.opacity, blend: v.blend, zoom: v.zoom, panX: v.panX, panY: v.panY,
                bass: v.bass, treble: v.treble,
              };
              trk.clips.push(b);
              count++;
            } else {
              const tc = c as TextClip | StickerClip;
              tc.len = t - c.start;
              const restLen = cLen - tc.len;
              if (tc.kind === 'text') {
                const src = tc as TextClip;
                trk.clips.push({
                  id: uid('clip'), kind: 'text', text: src.text, start: t, len: restLen,
                  x: src.x, y: src.y, volume: 1, muted: false,
                  style: { ...src.style }, anim: src.anim,
                });
              } else {
                const src = tc as StickerClip;
                trk.clips.push({
                  id: uid('clip'), kind: 'sticker', emoji: src.emoji, start: t, len: restLen,
                  x: src.x, y: src.y, size: src.size, rotation: src.rotation,
                  volume: 1, muted: false, anim: src.anim, opacity: src.opacity,
                });
              }
              count++;
            }
          }
        }
        reflowVideoTrack(d);
      });
      if (count > 0) {
        vibrate(8);
        get().toast(`Split ${count} clip${count > 1 ? 's' : ''} at playhead`, 'ok');
      } else {
        get().toast('Move the playhead inside a clip to split', 'info');
      }
    },

    freezeFrame() {
      const st = get();
      const c = st.selectedClipId && st.project ? findClip(st.project, st.selectedClipId) : null;
      if (!c || c.kind !== 'video') {
        get().toast('Select a video clip to freeze', 'info');
        return;
      }
      const el = engine.elementFor(c as MediaClip) as HTMLVideoElement | null;
      if (!el || !el.videoWidth) {
        get().toast('Video not ready yet', 'error');
        return;
      }
      playback.pause();
      engine.sync(playback.time, false);
      window.setTimeout(() => {
        try {
          const cv = document.createElement('canvas');
          cv.width = el.videoWidth;
          cv.height = el.videoHeight;
          const x = cv.getContext('2d');
          if (!x) return;
          x.drawImage(el, 0, 0);
          cv.toBlob((blob) => {
            if (!blob) return;
            const file = new File([blob], `freeze-${Math.round(playback.time * 100)}.jpg`, { type: 'image/jpeg' });
            void get().importFiles([file]);
          }, 'image/jpeg', 0.92);
        } catch {
          get().toast('Could not capture frame', 'error');
        }
      }, 180);
    },

    applyFilterToAll() {
      const st = get();
      const c = st.selectedClipId && st.project ? findClip(st.project, st.selectedClipId) : null;
      if (!c || (c.kind !== 'video' && c.kind !== 'image') || !c.filter) {
        get().toast('Select a clip with a filter first', 'info');
        return;
      }
      const src = deepClone(c.filter);
      commit(get, set, (p) => {
        for (const tr of p.tracks)
          for (const cc of tr.clips)
            if ((cc.kind === 'video' || cc.kind === 'image') && cc.id !== c.id)
              (cc as MediaClip).filter = deepClone(src);
      });
      vibrate(8);
      get().toast('Filter applied to all clips', 'ok');
    },

    applySpeedToAll() {
      const st = get();
      const c = st.selectedClipId && st.project ? findClip(st.project, st.selectedClipId) : null;
      if (!c || (c.kind !== 'video' && c.kind !== 'image')) return;
      const speed = (c as MediaClip).speed;
      commit(get, set, (p) => {
        for (const tr of p.tracks)
          for (const cc of tr.clips)
            if ((cc.kind === 'video' || cc.kind === 'image') && cc.id !== c.id)
              (cc as MediaClip).speed = speed;
        reflowVideoTrack(p);
      });
      vibrate(8);
      get().toast(`Speed ${speed}× applied to all clips`, 'ok');
    },

    applyMotionFxToAll() {
      const st = get();
      const c = st.selectedClipId && st.project ? findClip(st.project, st.selectedClipId) : null;
      if (!c || (c.kind !== 'video' && c.kind !== 'image')) return;
      const mc = c as MediaClip;
      if (!mc.motion && !mc.fx?.length && !mc.voiceFx) {
        get().toast('This clip has no motion or effects to copy', 'info');
        return;
      }
      const motion = mc.motion;
      const fx = mc.fx ? deepClone(mc.fx) : undefined;
      const voiceFx = mc.voiceFx;
      commit(get, set, (p) => {
        for (const tr of p.tracks)
          for (const cc of tr.clips)
            if ((cc.kind === 'video' || cc.kind === 'image') && cc.id !== c.id) {
              const target = cc as MediaClip;
              target.motion = motion;
              target.fx = fx ? deepClone(fx) : undefined;
              target.voiceFx = voiceFx;
            }
      });
      vibrate(8);
      get().toast('Motion & effects applied to all clips', 'ok');
    },

    resetClipCustom() {
      modifySelected(get, set, (c) => {
        if (c.kind === 'video' || c.kind === 'image') {
          const mc = c as MediaClip;
          mc.opacity = undefined;
          mc.blend = undefined;
          mc.zoom = undefined;
          mc.panX = undefined;
          mc.panY = undefined;
          mc.bass = undefined;
          mc.treble = undefined;
        } else if (c.kind === 'audio') {
          const a = c as AudioClip;
          a.bass = undefined;
          a.treble = undefined;
        } else if (c.kind === 'text') {
          const tc = c as TextClip;
          tc.style = { ...tc.style, opacity: undefined };
        } else if (c.kind === 'sticker') {
          (c as StickerClip).opacity = undefined;
        }
      });
      get().toast('Customizations reset', 'ok');
    },

    toggleTrackMute(trackId) {
      commit(get, set, (p) => {
        const tr = p.tracks.find((t) => t.id === trackId);
        if (tr) tr.muted = !tr.muted;
      }, { history: false });
    },

    toggleTrackLock(trackId) {
      commit(get, set, (p) => {
        const tr = p.tracks.find((t) => t.id === trackId);
        if (tr) tr.locked = !tr.locked;
      }, { history: false });
    },

    addAssetToTimeline(assetId) {
      const a = get().library.find((x) => x.id === assetId) ?? engine.getAsset(assetId);
      if (!a) return;
      void (async () => {
        let url = engine.urlFor(assetId);
        if (!url) {
          const blob = await db.getBlob(assetId);
          if (!blob) {
            get().toast('File missing from storage', 'error');
            return;
          }
          url = URL.createObjectURL(blob);
        }
        if (!engine.getAsset(assetId)) engine.registerAsset(a, url);
        commit(get, set, (p) => {
          const start = Math.max(0, playback.time);
          if (a.kind === 'audio') {
            const trk = ensureTrack(p, 'audio');
            trk.clips.push({
              id: uid('clip'), kind: 'audio', assetId, start,
              in: 0, out: Math.max(0.1, a.duration), volume: 1, muted: false,
            });
          } else {
            const trk = ensureTrack(p, 'video');
            trk.clips.push({
              id: uid('clip'), kind: a.kind, assetId, start,
              in: 0, out: a.kind === 'video' ? Math.max(0.1, a.duration - 0.02) : 3,
              speed: 1, volume: a.kind === 'video' ? 1 : 0, muted: a.kind !== 'video',
              filter: { preset: 'none', intensity: 0, params: {} },
              transform: { rotate: 0, flipH: false, flipV: false },
            });
            reflowVideoTrack(p);
          }
        });
        vibrate(8);
        get().toast(`Added “${a.name}”`, 'ok');
      })();
    },

    async setCoverFromFrame() {
      const st = get();
      if (!st.project) return;
      if (playback.playing) playback.pause();
      const cover = await captureCover(get);
      if (!cover) {
        get().toast('Could not capture a frame — pause and retry', 'error');
        return;
      }
      const pid = st.project.id;
      const existing = st.projects.find((m) => m.id === pid);
      const meta: ProjectMeta = {
        id: pid,
        name: st.project.name,
        cover,
        duration: projectDuration(st.project),
        ratio: st.project.ratio,
        clipCount: st.project.tracks.reduce((n, t) => n + t.clips.length, 0),
        createdAt: existing?.createdAt ?? st.project.createdAt,
        updatedAt: Date.now(),
      };
      try {
        await db.putMeta(meta);
        useApp.setState((s) => {
          const i = s.projects.findIndex((m) => m.id === meta.id);
          if (i >= 0) s.projects[i] = meta;
          else s.projects = [meta, ...s.projects];
        });
        get().toast('Project cover updated', 'ok');
      } catch {
        get().toast('Could not save cover', 'error');
      }
    },

    resetGlobalEffects() {
      commit(get, set, (p) => {
        p.effects = { vignette: 0, grain: 0, shake: 0, glow: 0 };
      });
      get().toast('Global effects reset', 'ok');
    },

    setRatio(key) {
      commit(get, set, (p) => {
        p.ratio = key;
        if (!p.origW || !p.origH) {
          const vt = p.tracks.find((t) => t.kind === 'video');
          const firstVideo = vt?.clips.find((c) => c.kind === 'video') as MediaClip | undefined;
          const a = firstVideo ? engine.getAsset(firstVideo.assetId) : undefined;
          p.origW = a?.width || 1920;
          p.origH = a?.height || 1080;
        }
      });
    },

    setBg(type, color) {
      commit(get, set, (p) => {
        p.bg = { type, color: color ?? p.bg.color };
      });
    },

    setEffect(key, v) {
      commit(get, set, (p) => {
        p.effects[key] = clamp(v, 0, 1);
      }, { history: false });
    },

    // ---------------- history ----------------

    undo() {
      const s = get();
      if (!s.project || s.historyPast.length === 0) return;
      const past = [...s.historyPast];
      const prev = past.pop()!;
      const future = [...s.historyFuture, deepClone(s.project)];
      set({ project: prev, historyPast: past, historyFuture: future, selectedClipId: null });
      engine.project = prev;
      if (!playback.playing) engine.sync(playback.time, false);
      playback.renderOnce();
      scheduleSave(get);
    },

    redo() {
      const s = get();
      if (!s.project || s.historyFuture.length === 0) return;
      const future = [...s.historyFuture];
      const next = future.pop()!;
      const past = [...s.historyPast, deepClone(s.project)];
      set({ project: next, historyPast: past, historyFuture: future, selectedClipId: null });
      engine.project = next;
      if (!playback.playing) engine.sync(playback.time, false);
      playback.renderOnce();
      scheduleSave(get);
    },

    // ---------------- exports library ----------------

    async saveExport(item, blob) {
      try {
        await db.putExport(item, blob);
        const exports = await db.getAllExports();
        set({ exports });
      } catch {
        get().toast('Could not save export', 'error');
      }
    },

    async deleteExport(id) {
      try {
        await db.deleteExport(id);
        set((s) => {
          s.exports = s.exports.filter((e) => e.id !== id);
        });
      } catch {
        /* ignore */
      }
    },
  }))
);

// ---------- helpers outside the store ----------

type Get = () => AppState;
type Set = (partial: Partial<AppState> | ((s: AppState) => void)) => void;

function commit(get: Get, set: Set, fn: (p: Project) => void, opts?: { history?: boolean; render?: boolean }) {
  const history = opts?.history !== false;
  const prev = get().project;
  if (!prev) return;
  useApp.setState((state) => {
    if (!state.project) return;
    fn(state.project as Project);
    if (history) {
      state.historyPast = [...state.historyPast.slice(-49), deepClone(prev)];
      state.historyFuture = [];
    }
  });
  engine.project = get().project;
  if (!playback.playing) {
    // keep media elements aligned with the edited timeline, then repaint
    engine.sync(playback.time, false);
    playback.renderOnce();
  } else if (opts?.render) {
    playback.renderOnce();
  }
  scheduleSave(get);
}

function modifySelected(get: Get, set: Set, fn: (c: Clip) => void, opts?: { history?: boolean }) {
  const id = get().selectedClipId;
  if (!id) return;
  commit(get, set, (p) => {
    const c = p.tracks.flatMap((t) => t.clips).find((x) => x.id === id);
    if (c) fn(c);
  }, opts);
}

function scheduleSave(get: Get) {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    void saveNow(get);
  }, 700);
}

async function captureCover(get: Get): Promise<string | undefined> {
  try {
    const p = get().project;
    if (!p) return undefined;
    if (playback.playing || isExporting()) return undefined; // don't touch media elements mid-playback/export
    const { w, h } = resolveRatio(p.ratio, p.origW, p.origH);
    const tw = 240;
    const th = Math.max(2, Math.round((tw * h) / w));
    const c = document.createElement('canvas');
    const t = playback.time > 0.2 ? playback.time : 0.2;
    engine.sync(Math.min(t, Math.max(0, projectDuration(p) - 0.01)), false);
    renderFrame({
      canvas: c,
      project: p,
      t: Math.min(t, Math.max(0, projectDuration(p) - 0.01)),
      targetW: tw,
      targetH: th,
      getVideo: (clip) => engine.elementFor(clip) as HTMLVideoElement | null,
      getImage: (id) => engine.imageFor(id),
      getAsset: (id) => engine.getAsset(id),
    });
    return c.toDataURL('image/jpeg', 0.7);
  } catch {
    return undefined;
  }
}

async function saveNow(get: Get) {
  const p = get().project;
  if (!p) return;
  try {
    p.updatedAt = Date.now();
    const cover = await captureCover(get);
    const existing = get().projects.find((m) => m.id === p.id);
    const meta: ProjectMeta = {
      id: p.id,
      name: p.name,
      cover: cover ?? existing?.cover,
      duration: projectDuration(p),
      ratio: p.ratio,
      clipCount: p.tracks.reduce((n, t) => n + t.clips.length, 0),
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
    };
    await db.putProject(deepClone(p));
    await db.putMeta(meta);
    useApp.setState((s) => {
      const i = s.projects.findIndex((m) => m.id === meta.id);
      if (i >= 0) s.projects[i] = meta;
      else s.projects = [meta, ...s.projects];
      s.projects.sort((a, b) => b.updatedAt - a.updatedAt);
    });
  } catch (e) {
    console.error('save failed', e);
  }
}

function queueThumbs(get: Get) {
  const p = get().project;
  if (!p) return;
  void (async () => {
    for (const tr of [...p.tracks]) {
      for (const c of [...tr.clips]) {
        if (c.kind === 'video' && !c.thumbs?.length) {
          const thumbs = await engine.generateThumbs(c as MediaClip, 8);
          if (thumbs.length) {
            useApp.setState((s) => {
              if (!s.project) return;
              const cc = s.project.tracks.flatMap((t) => t.clips).find((x) => x.id === c.id) as MediaClip | undefined;
              if (cc) cc.thumbs = thumbs;
            });
            playback.renderOnce();
            scheduleSave(get);
          }
        }
      }
    }
  })();
}

export { commit, saveNow };
export type { MediaClipPatch };