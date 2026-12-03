import { useEffect, useState } from 'react';
import { player, type PlayerState } from './lib/player';

export function usePlayer(): PlayerState {
  const [state, setState] = useState(player.snapshot);
  useEffect(() => player.subscribe(setState), []);
  return state;
}
