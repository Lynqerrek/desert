import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  Pause,
  Play,
  RotateCcw,
  User,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { DesertCanvas } from './components/DesertCanvas';
import { DesertWindAudio } from './scene/desertAudio';
import type { CameraMode } from './scene/createDesertScene';

export default function App() {
  const [cameraMode, setCameraMode] = useState<CameraMode>('third-person');
  const [drifting, setDrifting] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [soundOn, setSoundOn] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const [resetSignal, setResetSignal] = useState(0);

  const audioRef = useRef<DesertWindAudio | null>(null);
  const cameraModeRef = useRef<CameraMode>(cameraMode);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  useEffect(() => {
    const timer = window.setTimeout(() => setShowHint(false), 7500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH') {
        setControlsOpen((prev) => !prev);
      } else if (e.code === 'KeyV') {
        setCameraMode((prev) => (prev === 'third-person' ? 'aerial' : 'third-person'));
      } else if (
        e.code === 'Space' &&
        e.target === document.body &&
        cameraModeRef.current === 'aerial'
      ) {
        e.preventDefault();
        setDrifting((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      audioRef.current?.dispose();
    };
  }, []);

  const handleUserInteract = useCallback(() => {
    setShowHint(false);
  }, []);

  const handleFootstep = useCallback((intensity: number) => {
    audioRef.current?.playFootstep(intensity);
  }, []);

  const handleWindChange = useCallback((speed: number, gust: number) => {
    audioRef.current?.setWind(speed, gust);
  }, []);

  const handleToggleSound = useCallback(() => {
    if (!audioRef.current) {
      audioRef.current = new DesertWindAudio();
    }
    setSoundOn((prev) => {
      const next = !prev;
      audioRef.current?.setEnabled(next);
      return next;
    });
  }, []);

  const handleToggleCamera = useCallback(() => {
    setCameraMode((prev) => (prev === 'third-person' ? 'aerial' : 'third-person'));
    setShowHint(true);
  }, []);

  const handleReset = useCallback(() => {
    setResetSignal((n) => n + 1);
  }, []);

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#181726]">
      <DesertCanvas
        drifting={drifting}
        cameraMode={cameraMode}
        resetSignal={resetSignal}
        onUserInteract={handleUserInteract}
        onFootstep={handleFootstep}
        onWindChange={handleWindChange}
      />

      {/* Quiet interaction whisper that fades away cleanly so only the desert remains */}
      <p
        className={`pointer-events-none fixed bottom-5 left-6 z-10 text-xs tracking-wide text-[#f6e3d3]/70 transition-opacity duration-700 ${
          showHint ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {cameraMode === 'third-person'
          ? 'WASD to walk · Shift to run · Space to jump · Drag to orbit · Scroll to zoom'
          : 'Drag to look · Scroll for altitude · WASD to move'}
      </p>

      {/* Ultra-minimal collapsible dusk traversal control anchored quietly bottom-right */}
      <div className="fixed bottom-4 right-5 z-10 flex flex-col items-end gap-2">
        {controlsOpen && (
          <div className="flex items-center gap-1 rounded-lg border border-[#f3d4bc]/15 bg-[#1b1522]/85 p-1 text-[#f3dfd0]">
            <button
              type="button"
              onClick={handleToggleCamera}
              aria-label={cameraMode === 'third-person' ? 'Switch to aerial camera' : 'Switch to third-person view'}
              className="flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors hover:bg-[#f3d4bc]/12 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {cameraMode === 'third-person' ? (
                <>
                  <User className="h-3.5 w-3.5" />
                  <span>3rd Person</span>
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>Aerial</span>
                </>
              )}
            </button>

            {cameraMode === 'aerial' && (
              <button
                type="button"
                onClick={() => setDrifting((prev) => !prev)}
                aria-label={drifting ? 'Pause drift' : 'Resume drift'}
                className="flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors hover:bg-[#f3d4bc]/12 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] whitespace-nowrap shrink-0 cursor-pointer"
              >
                {drifting ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                <span>{drifting ? 'Pause' : 'Drift'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleSound}
              aria-label={soundOn ? 'Mute sound' : 'Play sound'}
              className="flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors hover:bg-[#f3d4bc]/12 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {soundOn ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
              <span>{soundOn ? 'Sound On' : 'Sound Off'}</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              aria-label="Reset view"
              className="flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors hover:bg-[#f3d4bc]/12 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset</span>
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => setControlsOpen((prev) => !prev)}
          aria-expanded={controlsOpen}
          aria-label={controlsOpen ? 'Hide controls' : 'Show controls'}
          className="flex min-h-[36px] items-center gap-1.5 rounded-md border border-[#f3d4bc]/15 bg-[#1b1522]/75 px-2.5 text-xs text-[#f3dfd0]/80 transition-colors hover:bg-[#1b1522]/90 hover:text-[#f6e3d3] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] whitespace-nowrap shrink-0 cursor-pointer"
        >
          {controlsOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          <span>Controls</span>
        </button>
      </div>
    </main>
  );
}
