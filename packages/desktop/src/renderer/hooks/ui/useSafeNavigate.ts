import { useCallback, useContext } from 'react';
import { UNSAFE_NavigationContext, type To } from 'react-router-dom';

/**
 * Navigasi aman React Router yang tidak melempar error bila komponen dirender
 * tanpa <Router> (misalnya pada unit test terisolasi).
 */
export function useSafeNavigate(): (to: To, options?: { state?: unknown; replace?: boolean }) => void {
  const navCtx = useContext(UNSAFE_NavigationContext);
  return useCallback(
    (to: To, options?: { state?: unknown; replace?: boolean }) => {
      if (!navCtx?.navigator) return;
      if (options?.replace) {
        navCtx.navigator.replace(to, options.state);
      } else {
        navCtx.navigator.push(to, options?.state);
      }
    },
    [navCtx]
  );
}
