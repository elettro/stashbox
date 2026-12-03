import { offline, type OfflineState } from './lib/offline';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { counts, type Counts } from './lib/counts';
import type { Song } from './lib/catalog';
import { cart, type CartLine } from './lib/shop';
import { player, type PlayerState } from './lib/player';
import { account, type AccountState } from './lib/account';

export function usePlayer(): PlayerState {
  const [state, setState] = useState(player.snapshot);
  useEffect(() => player.subscribe(setState), []);
  return state;
}

export function useAccount(): AccountState {
  const [state, setState] = useState(account.snapshot);
  useEffect(() => account.subscribe(setState), []);
  return state;
}

export function useCounts(song: Song | undefined): Counts {
  useSyncExternalStore(counts.subscribe, counts.getVersion);
  return song ? counts.get(song) : { likes: 0, shares: 0 };
}

export function useCart(): CartLine[] {
  return useSyncExternalStore(cart.subscribe, cart.snapshot);
}

export function useOffline(): OfflineState {
  return useSyncExternalStore(offline.subscribe, offline.getSnapshot);
}
