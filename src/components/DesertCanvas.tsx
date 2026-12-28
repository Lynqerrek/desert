import { useEffect, useRef, useState } from 'react';
import {
  createDesertScene,
  type CameraMode,
  type DesertSceneController,
} from '../scene/createDesertScene';

interface DesertCanvasProps {
  drifting: boolean;
  cameraMode: CameraMode;
  timeOfDay: number;
  resetSignal: number;
  onUserInteract: () => void;
  onFootstep?: (intensity: number) => void;
  onWindChange?: (speed: number, gust: number) => void;
}

export function DesertCanvas({
  drifting,
  cameraMode,
  timeOfDay,
  resetSignal,
  onUserInteract,
  onFootstep,
  onWindChange,
}: DesertCanvasProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<DesertSceneController | null>(null);
  const driftingRef = useRef(drifting);
  const cameraModeRef = useRef<CameraMode>(cameraMode);
  const timeOfDayRef = useRef(timeOfDay);
  const onFootstepRef = useRef(onFootstep);
  const onWindChangeRef = useRef(onWindChange);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [contextLost, setContextLost] = useState(false);

  // Keep latest prop refs synced without tearing down WebGL context
  useEffect(() => {
    driftingRef.current = drifting;
    controllerRef.current?.setDrifting(drifting);
  }, [drifting]);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
    controllerRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  useEffect(() => {
    timeOfDayRef.current = timeOfDay;
    controllerRef.current?.setTimeOfDay(timeOfDay);
  }, [timeOfDay]);

  useEffect(() => {
    onFootstepRef.current = onFootstep;
    controllerRef.current?.setOnFootstep((intensity) => onFootstepRef.current?.(intensity));
  }, [onFootstep]);

  useEffect(() => {
    onWindChangeRef.current = onWindChange;
    controllerRef.current?.setOnWindChange((speed, gust) => onWindChangeRef.current?.(speed, gust));
  }, [onWindChange]);

  // Trigger smooth camera reset when user clicks Reset
  const prevResetRef = useRef(resetSignal);
  useEffect(() => {
    if (resetSignal !== prevResetRef.current) {
      prevResetRef.current = resetSignal;
      controllerRef.current?.resetView();
    }
  }, [resetSignal]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const controller = createDesertScene(
      container,
      () => setWebglUnavailable(true),
      (lost) => setContextLost(lost)
    );
    controllerRef.current = controller;
    controller.setDrifting(driftingRef.current);
    controller.setCameraMode(cameraModeRef.current);
    controller.setTimeOfDay(timeOfDayRef.current);
    controller.setOnFootstep((intensity) => onFootstepRef.current?.(intensity));
    controller.setOnWindChange((speed, gust) => onWindChangeRef.current?.(speed, gust));

    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  if (webglUnavailable) {
    return (
      <div
        className="fixed inset-0 flex items-end justify-start p-8"
        style={{
          background:
            'linear-gradient(180deg, #10152a 0%, #3a2a42 38%, #9f5246 64%, #d98249 76%, #6b3b2c 88%, #26181c 100%)',
        }}
      >
        <p className="text-sm text-[#f3dfd0]/85">
          WebGL is unavailable in this browser. Please enable hardware acceleration to view the dusk desert.
        </p>
      </div>
    );
  }

  return (
    <>
      <div
        ref={mountRef}
        className="fixed inset-0 w-full h-full overflow-hidden"
        onPointerDown={onUserInteract}
        onWheel={onUserInteract}
      />
      {contextLost && (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-[#181523]/80 text-[#f3dfd0] text-sm">
          Restoring graphics context…
        </div>
      )}
    </>
  );
}
