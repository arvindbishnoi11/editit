import { useEffect } from 'react';
import { useApp } from './state/store';
import { playback } from './engine/playback';
import { engine } from './engine/media';
import { HomeScreen } from './components/home/HomeScreen';
import { EditorScreen } from './components/editor/EditorScreen';
import { LogoMark } from './components/Icons';

export default function App() {
  const ready = useApp((s) => s.ready);
  const screen = useApp((s) => s.screen);
  const toasts = useApp((s) => s.toasts);

  useEffect(() => {
    void useApp.getState().init();
    playback.onPlayingChange = (b) => useApp.getState().setPlayingUi(b);
    engine.onMediaEvent = () => playback.renderOnce();

    // Android hardware back button (Capacitor native shell; no-op on web)
    let cancelled = false;
    void import('@capacitor/app')
      .then(({ App }) => {
        if (cancelled) return;
        void App.addListener('backButton', () => {
          const s = useApp.getState();
          if (s.screen === 'editor') {
            if (s.tab) s.openTab(null);
            else if (s.sheet) s.openSheet(null);
            else void s.backHome();
          } else {
            void App.exitApp();
          }
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <div className="splash">
        <div className="splash-logo">
          <LogoMark size={64} />
        </div>
        <span>editit</span>
      </div>
    );
  }

  return (
    <>
      {screen === 'home' ? <HomeScreen /> : <EditorScreen />}
      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} onClick={() => useApp.getState().dismissToast(t.id)}>
            {t.msg}
          </div>
        ))}
      </div>
    </>
  );
}