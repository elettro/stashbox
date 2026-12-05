import { useEffect, useRef } from 'react';

/**
 * Android's Back button (or back gesture). Whatever is open on top (a sheet, the picture viewer, Now Playing)
 * registers a close handler here while it is open; Back runs the newest one. With nothing open, App.tsx steps
 * back inside the current screen, then to Radio, then sends the app to the background (music keeps playing).
 */
const stack: Array<{ current: () => void }> = [];

export function useBackHandler(active: boolean, handler: () => void) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    if (!active) return;
    stack.push(ref);
    return () => {
      const i = stack.lastIndexOf(ref);
      if (i >= 0) stack.splice(i, 1);
    };
  }, [active]);
}

/** Runs the newest open handler. False when nothing is open. */
export function runBackHandler(): boolean {
  const top = stack[stack.length - 1];
  if (!top) return false;
  top.current();
  return true;
}

/** The on-screen Back control of the screen showing now (All Songs, Search, the 3D Room, Library pages), if any. */
export function screenBackButton(root: ParentNode = document): HTMLElement | null {
  return root.querySelector<HTMLElement>('.app__content .back-button, .app__content .room__back');
}
