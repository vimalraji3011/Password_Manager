'use client';

import * as React from 'react';
import { apiFetch } from '@/hooks/use-api';

/**
 * Ends the session when the user leaves the application.
 *
 * A closing page cannot tell "tab closed" from "refresh", so it only starts a
 * short server-side countdown. Whatever is still open — the reloaded page, or
 * another tab — cancels it with a heartbeat; if nothing does, the session dies.
 */
const LEFT_KEY = 'opm:tab-left';

export function SessionGuard() {
  React.useEffect(() => {
    const timers: number[] = [];

    const heartbeat = () => {
      apiFetch('/api/auth/heartbeat', { method: 'POST' }).catch(() => {
        // A dead session is handled by apiFetch, which leaves the page.
      });
    };

    // Twice: the previous page's "leave" may reach the server after the first one.
    const confirmPresence = () => {
      heartbeat();
      timers.push(window.setTimeout(heartbeat, 3_000));
    };

    const onPageHide = () => {
      void fetch('/api/auth/leave', {
        method: 'POST',
        headers: { 'x-requested-with': 'opm-app' },
        credentials: 'same-origin',
        keepalive: true, // survives the page unloading
      });
      try {
        window.localStorage.setItem(LEFT_KEY, String(Date.now()));
      } catch {
        // Without storage, other tabs rely on their next request.
      }
    };

    // Another tab closed. Storage events arrive even in background tabs.
    const onStorage = (event: StorageEvent) => {
      if (event.key === LEFT_KEY) timers.push(window.setTimeout(heartbeat, 1_000));
    };

    // Restored from the back/forward cache.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) confirmPresence();
    };

    confirmPresence();
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('storage', onStorage);

    return () => {
      timers.forEach(window.clearTimeout);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  return null;
}
