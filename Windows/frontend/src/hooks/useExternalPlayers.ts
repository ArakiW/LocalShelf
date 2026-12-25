import { useEffect, useMemo, useState } from 'react';
import { apiGet, isAbortError } from '../api';
import type { ExternalPlayer } from '../types';

const STORAGE_KEY = 'localshelf_external_player';
const PREFERRED_IDS = ['mpv', 'potplayer', 'vlc'];

let cachedPlayers: ExternalPlayer[] | null = null;
let inflightRequest: Promise<ExternalPlayer[]> | null = null;

function pickPreferred(list: ExternalPlayer[]): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && list.some((p) => p.id === saved)) return saved;
  } catch {
    /* ignore storage errors */
  }
  for (const id of PREFERRED_IDS) {
    if (list.some((p) => p.id === id)) return id;
  }
  return list[0]?.id || 'default';
}

export function useExternalPlayers() {
  const [players, setPlayers] = useState<ExternalPlayer[]>(() => cachedPlayers || []);
  const [selectedPlayer, setSelectedPlayerState] = useState<string>(() =>
    cachedPlayers ? pickPreferred(cachedPlayers) : 'default'
  );

  useEffect(() => {
    if (cachedPlayers) {
      setPlayers(cachedPlayers);
      setSelectedPlayerState((prev) =>
        cachedPlayers!.some((p) => p.id === prev) ? prev : pickPreferred(cachedPlayers!)
      );
      return;
    }

    let cancelled = false;
    const req =
      inflightRequest ||
      apiGet<ExternalPlayer[]>('/api/system/players')
        .then((list) => {
          const safe = Array.isArray(list) ? list : [];
          cachedPlayers = safe;
          return safe;
        })
        .catch((err) => {
          if (!isAbortError(err)) return [];
          return [];
        })
        .finally(() => {
          inflightRequest = null;
        });

    inflightRequest = req;

    req.then((list) => {
      if (cancelled) return;
      setPlayers(list);
      if (list.length > 0) {
        setSelectedPlayerState(pickPreferred(list));
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  const setSelectedPlayer = (id: string) => {
    setSelectedPlayerState(id);
    try {
      localStorage.setItem(STORAGE_KEY, id);
    } catch {
      /* ignore */
    }
  };

  const selectedPlayerName = useMemo(
    () => players.find((p) => p.id === selectedPlayer)?.name || '系统播放器',
    [players, selectedPlayer]
  );

  return {
    players,
    selectedPlayer,
    setSelectedPlayer,
    selectedPlayerName,
  };
}
