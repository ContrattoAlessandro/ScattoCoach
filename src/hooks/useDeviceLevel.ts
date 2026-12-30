import { useCallback, useEffect, useRef, useState } from 'react';
import { attitudeFrom, blendAttitude, screenQuarter, type Attitude } from '../camera/gravity';

type SensorAccess = 'checking' | 'needs-tap' | 'granted' | 'denied' | 'missing';

interface PermissionGate {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

const gate = () => (window as { DeviceOrientationEvent?: PermissionGate }).DeviceOrientationEvent;

/**
 * Assetto del telefono dalla gravita'. Il permesso, dove serve, va chiesto con un tocco e una volta
 * sola; se gli eventi arrivano comunque non si chiede nulla.
 */
export function useDeviceLevel(enabled: boolean) {
  const [access, setAccess] = useState<SensorAccess>('checking');
  const [attitude, setAttitude] = useState<Attitude | null>(null);
  /** Valori piu' recenti per il ciclo dal vivo, senza ridisegnare. */
  const latest = useRef<{ attitude: Attitude | null; spin: number | null }>({ attitude: null, spin: null });

  useEffect(() => {
    if (!enabled) return;
    if (!gate()) {
      setAccess('missing');
      return;
    }
    let shown: Attitude | null = null;
    let lastDraw = 0;
    const onOrientation = ({ beta, gamma }: DeviceOrientationEvent) => {
      if (beta === null || gamma === null) return;
      const known = latest.current.attitude;
      const raw = attitudeFrom(beta, gamma, known?.quarter ?? 0);
      const next = blendAttitude(known, raw, 0.35);
      latest.current.attitude = next;
      setAccess('granted');
      // Il mirino si ridisegna solo per cambi visibili, al massimo 20 volte al secondo.
      const now = performance.now();
      const visible = !shown || shown.quarter !== next.quarter || shown.overhead !== next.overhead || Math.abs(shown.roll - next.roll) > 0.2 || Math.abs(shown.pitch - next.pitch) > 1.5;
      if (visible && now - lastDraw > 50) {
        lastDraw = now;
        shown = next;
        setAttitude(next);
      }
    };
    const onMotion = ({ rotationRate: rate }: DeviceMotionEvent) => {
      if (rate?.alpha == null || rate.beta == null || rate.gamma == null) return;
      const spin = Math.hypot(rate.alpha, rate.beta, rate.gamma);
      latest.current.spin = latest.current.spin === null ? spin : latest.current.spin * 0.7 + spin * 0.3;
    };
    window.addEventListener('deviceorientation', onOrientation);
    window.addEventListener('devicemotion', onMotion);
    // Nessun evento entro poco: o serve il permesso, o il dispositivo non ha sensori.
    const timer = setTimeout(() => {
      setAccess((now) => (now !== 'checking' ? now : gate()?.requestPermission ? 'needs-tap' : 'missing'));
    }, 900);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('deviceorientation', onOrientation);
      window.removeEventListener('devicemotion', onMotion);
      latest.current = { attitude: null, spin: null };
      setAttitude(null);
    };
  }, [enabled]);

  /** Da chiamare dentro un tocco dell'utente. */
  const requestAccess = useCallback(async () => {
    const ask = gate()?.requestPermission;
    if (!ask) return;
    try {
      // Va chiamato come metodo del costruttore, altrimenti il browser lo rifiuta.
      const answers = await Promise.all([
        gate()!.requestPermission!(),
        (window as { DeviceMotionEvent?: PermissionGate }).DeviceMotionEvent?.requestPermission?.() ?? 'granted',
      ]);
      setAccess(answers[0] === 'granted' ? 'granted' : 'denied');
    } catch {
      setAccess('denied');
    }
  }, []);

  return { access, attitude, latest, requestAccess };
}

/** Quarto di giro della scena rispetto allo schermo, che il browser puo' aver gia' ruotato. */
export function useScreenQuarter(attitude: Attitude | null): Attitude['quarter'] {
  const [angle, setAngle] = useState(() => window.screen.orientation?.angle ?? 0);
  useEffect(() => {
    const orientation = window.screen.orientation;
    if (!orientation) return;
    const onChange = () => setAngle(orientation.angle);
    orientation.addEventListener('change', onChange);
    return () => orientation.removeEventListener('change', onChange);
  }, []);
  return screenQuarter(attitude?.quarter ?? 0, attitude ? angle : 0);
}
