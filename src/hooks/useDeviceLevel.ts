import { useCallback, useEffect, useState } from 'react';

interface DeviceOrientationEventWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>;
}

export function useDeviceLevel(enabled: boolean) {
  const [tiltDegrees, setTiltDegrees] = useState<number | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);
  const [permissionGranted, setPermissionGranted] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return;
    }

    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
    if (typeof ctor.requestPermission === 'function') {
      setNeedsPermission(true);
    } else {
      setPermissionGranted(true);
    }
  }, []);

  const requestPermission = useCallback(async (): Promise<boolean> => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      return false;
    }
    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationEventWithPermission;
    if (typeof ctor.requestPermission !== 'function') {
      setPermissionGranted(true);
      setNeedsPermission(false);
      return true;
    }

    try {
      const result = await ctor.requestPermission();
      const granted = result === 'granted';
      setPermissionGranted(granted);
      setNeedsPermission(!granted);
      return granted;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    if (!enabled || !permissionGranted) {
      setTiltDegrees(null);
      return;
    }

    const handleOrientation = (event: DeviceOrientationEvent) => {
      if (event.beta === null || event.gamma === null) return;

      // Ignore flat-on-table top-down shooting (e.g. food flat-lay) so level doesn't confuse roll
      if (Math.abs(event.beta) < 22 || Math.abs(event.beta) > 158) {
        setTiltDegrees(null);
        return;
      }

      const screenAngle = window.screen?.orientation?.angle ?? 0;
      let roll = event.gamma;

      if (screenAngle === 90) {
        roll = event.beta;
      } else if (screenAngle === 270 || screenAngle === -90) {
        roll = -event.beta;
      }

      // Normalize extreme wrap-around
      if (roll > 45) roll = 45;
      if (roll < -45) roll = -45;

      setTiltDegrees((prev) => (prev === null ? roll : prev * 0.72 + roll * 0.28));
    };

    window.addEventListener('deviceorientation', handleOrientation, true);
    return () => {
      window.removeEventListener('deviceorientation', handleOrientation, true);
    };
  }, [enabled, permissionGranted]);

  return {
    tiltDegrees,
    needsPermission,
    permissionGranted,
    requestPermission,
  };
}
