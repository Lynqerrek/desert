import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Compass,
  Eye,
  Moon,
  Pause,
  Play,
  RotateCcw,
  Sun,
  Sunrise,
  Sunset,
  User,
} from 'lucide-react';
import { DesertCanvas } from './components/DesertCanvas';
import type { CameraMode } from './scene/createDesertScene';
import {
  DEFAULT_TIME_HOUR,
  formatHourLabel,
  getTimePeriodLabel,
} from './scene/timeOfDay';

const CAMERA_CYCLE: CameraMode[] = ['third-person', 'first-person', 'aerial'];
function nextCameraMode(current: CameraMode): CameraMode {
  return CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(current) + 1) % CAMERA_CYCLE.length];
}

export default function App() {
  const [cameraMode, setCameraMode] = useState<CameraMode>('third-person');
  const [drifting, setDrifting] = useState(() => {
    if (typeof window === 'undefined') return true;
    return !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });
  const [controlsOpen, setControlsOpen] = useState(false);
  const [showHint, setShowHint] = useState(true);
  const [resetSignal, setResetSignal] = useState(0);
  const [timeOfDay, setTimeOfDay] = useState(DEFAULT_TIME_HOUR);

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
        setCameraMode(nextCameraMode);
        setShowHint(true);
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
    };
  }, []);

  const handleUserInteract = useCallback(() => {
    setShowHint(false);
  }, []);

  const handleToggleCamera = useCallback(() => {
    setCameraMode(nextCameraMode);
    setShowHint(true);
  }, []);

  const handleReset = useCallback(() => {
    setResetSignal((n) => n + 1);
  }, []);

  const periodLabel = getTimePeriodLabel(timeOfDay);
  const formattedTime = formatHourLabel(timeOfDay);
  const TimeIcon =
    periodLabel === 'Night'
      ? Moon
      : periodLabel === 'Dawn' || periodLabel === 'First Light'
        ? Sunrise
        : periodLabel === 'Golden Hour' || periodLabel === 'Dusk' || periodLabel === 'Blue Hour'
          ? Sunset
          : Sun;

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#181726]">
      <DesertCanvas
        drifting={drifting}
        cameraMode={cameraMode}
        timeOfDay={timeOfDay}
        resetSignal={resetSignal}
        onUserInteract={handleUserInteract}
      />

      {/* Compact bottom-center time-of-day slider with subtle 24-hour sky gradient track */}
      <div className="fixed bottom-4 left-4 z-10 flex items-center gap-2.5 rounded-lg border border-[#f3d4bc]/15 bg-[#1b1522]/85 px-3 py-2 text-[#f3dfd0] sm:left-1/2 sm:-translate-x-1/2 sm:gap-3 sm:px-3.5">
        <div className="flex items-center gap-1.5 whitespace-nowrap sm:min-w-[108px]">
          <TimeIcon className="h-3.5 w-3.5 shrink-0 text-[#f2b26e]" />
          <span className="text-xs font-medium tabular-nums text-[#f6e3d3]">
            {formattedTime}
          </span>
          <span className="hidden text-[11px] text-[#f3dfd0]/65 sm:inline">
            {periodLabel}
          </span>
        </div>
        <input
          type="range"
          min={0}
          max={24}
          step={0.05}
          value={timeOfDay}
          aria-label="Time of day"
          onPointerDown={handleUserInteract}
          onChange={(e) => setTimeOfDay(parseFloat(e.target.value))}
          className="h-1.5 w-28 cursor-pointer appearance-none rounded-full sm:w-48 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border [&::-webkit-slider-thumb]:border-[#1b1522] [&::-webkit-slider-thumb]:bg-[#f6e3d3] [&::-webkit-slider-thumb]:shadow-sm [&::-moz-range-thumb]:h-3.5 [&::-moz-range-thumb]:w-3.5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border [&::-moz-range-thumb]:border-[#1b1522] [&::-moz-range-thumb]:bg-[#f6e3d3]"
          style={{
            background:
              'linear-gradient(90deg, #0b1128 0%, #111b3b 18%, #2e325c 23%, #e59362 27%, #6aa9e8 36%, #4e91de 52%, #75ace0 66%, #eda15a 73%, #cf5d32 78%, #282040 83%, #0e1633 88%, #0b1128 100%)',
          }}
        />
      </div>

      {/* Quiet interaction whisper that fades away cleanly so only the desert remains */}
      <p
        className={`pointer-events-none fixed bottom-16 left-1/2 z-10 w-[calc(100vw-2rem)] -translate-x-1/2 text-center text-xs tracking-wide text-[#f6e3d3]/70 transition-opacity duration-700 xl:bottom-5 xl:left-6 xl:w-auto xl:translate-x-0 xl:text-left ${
          showHint ? 'opacity-100' : 'opacity-0'
        }`}
      >
        {cameraMode === 'third-person'
          ? 'WASD to walk · Shift to run · Space to jump · Drag to orbit · Scroll to zoom · V for view'
          : cameraMode === 'first-person'
            ? 'WASD to walk · Shift to run · Space to jump · Drag to look · V for view'
            : 'Drag to look · Scroll for altitude · WASD to move · V for view'}
      </p>

      {/* Ultra-minimal collapsible dusk traversal control anchored quietly bottom-right */}
      <div className="fixed bottom-4 right-5 z-10 flex flex-col items-end gap-2">
        {controlsOpen && (
          <div className="flex items-center gap-1 rounded-lg border border-[#f3d4bc]/15 bg-[#1b1522]/85 p-1 text-[#f3dfd0]">
            <button
              type="button"
              onClick={handleToggleCamera}
              aria-label={
                cameraMode === 'third-person'
                  ? 'Switch to first-person view'
                  : cameraMode === 'first-person'
                    ? 'Switch to aerial camera'
                    : 'Switch to third-person view'
              }
              className="flex min-h-[38px] items-center gap-1.5 rounded-md px-3 text-xs font-medium transition-colors hover:bg-[#f3d4bc]/12 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#f2b26e] whitespace-nowrap shrink-0 cursor-pointer"
            >
              {cameraMode === 'third-person' ? (
                <>
                  <User className="h-3.5 w-3.5" />
                  <span>3rd Person</span>
                </>
              ) : cameraMode === 'first-person' ? (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  <span>1st Person</span>
                </>
              ) : (
                <>
                  <Compass className="h-3.5 w-3.5" />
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
