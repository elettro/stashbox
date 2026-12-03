import { useEffect, useState } from 'react';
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
