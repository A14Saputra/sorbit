import { useEffect } from 'react';
import { ipcBridge } from '@/common';
import {
  isSorbitAndroidApk,
  setNativeActiveTarget,
  SORBIT_APP_RESUME_EVENT,
} from '@/renderer/utils/platform/sorbitNativeBridge';

export const ACTIVE_LEASE_RENEW_INTERVAL_MS = 30_000;

export type ActiveLeaseTarget = { type: 'conversation'; id?: string | null } | { type: 'team'; id?: string | null };

export function useActiveLease(target: ActiveLeaseTarget): void {
  useEffect(() => {
    const id = target.id;
    if (!id) return;

    const keepAliveInBackground = isSorbitAndroidApk();
    setNativeActiveTarget(target.type, id);

    let intervalId: ReturnType<typeof setInterval> | undefined;

    const renew = () => {
      if (target.type === 'conversation') {
        void ipcBridge.conversation.activeLease.invoke({ conversation_id: id }).catch(() => {});
      } else {
        void ipcBridge.team.activeLease.invoke({ team_id: id }).catch(() => {});
      }
    };

    const stop = () => {
      if (intervalId !== undefined) {
        clearInterval(intervalId);
        intervalId = undefined;
      }
    };

    const start = () => {
      if (!keepAliveInBackground && document.visibilityState === 'hidden') {
        stop();
        return;
      }
      stop();
      renew();
      intervalId = setInterval(renew, ACTIVE_LEASE_RENEW_INTERVAL_MS);
    };

    const handleVisibilityChange = () => {
      if (!keepAliveInBackground && document.visibilityState === 'hidden') {
        stop();
      } else {
        start();
      }
    };

    const handleResume = () => {
      start();
    };

    start();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleResume);
    window.addEventListener(SORBIT_APP_RESUME_EVENT, handleResume);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleResume);
      window.removeEventListener(SORBIT_APP_RESUME_EVENT, handleResume);
      stop();
      setNativeActiveTarget('', '');
    };
  }, [target.id, target.type]);
}
