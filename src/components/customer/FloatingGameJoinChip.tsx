'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Gamepad2, Loader2 } from 'lucide-react';
import { api } from '@/lib/api-client';
import { useToast } from '@/components/ui/toast';
import type { RestaurantGameInfo } from '@/types';

/**
 * Small red "Join game" chip pinned to the bottom-right of every guest screen
 * while a restaurant game is open for joining. It rides on the state poll the
 * phone already makes (CustomerProvider refreshes it every few seconds), so a
 * game going live appears without a manual refresh — on the menu, status and
 * every other guest page, not just the table landing page.
 */
export function FloatingGameJoinChip({
  game,
  tableCode,
}: {
  game: RestaurantGameInfo | null;
  tableCode: string;
}) {
  const router = useRouter();
  const { push } = useToast();
  const [busy, setBusy] = React.useState(false);

  // the server's clock, not this phone's: the offset is refreshed with every poll
  const offset = React.useMemo(
    () => (game ? new Date(game.serverNow).getTime() - Date.now() : 0),
    [game?.serverNow, game?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (!game || game.phase !== 'join') return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [game?.id, game?.phase]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!game || game.phase !== 'join' || game.joined || game.left || game.tableFull) return null;

  const secs = Math.max(0, Math.ceil((new Date(game.startsAt).getTime() - (now + offset)) / 1000));
  const mmss = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

  async function join() {
    if (busy) return;
    setBusy(true);
    try {
      const out = await api.post<{ roundId: string }>('/api/public/games/start', {
        table_code: tableCode,
        payload: { mode: 'restaurant', categoryId: null },
      });
      router.push(`/t/${tableCode}/games/round/${out.roundId}`);
    } catch (err) {
      push(err instanceof Error ? err.message : 'Could not join the game', 'error');
      setBusy(false);
    }
  }

  return (
    <button
      type="button"
      onClick={join}
      disabled={busy}
      className="fixed bottom-4 right-4 z-50 flex items-center gap-2 rounded-full bg-red-600 px-4 py-2.5 text-sm font-bold text-white shadow-lg transition active:scale-95 disabled:opacity-70"
      aria-label={`Join the restaurant game, starts in ${mmss}`}
    >
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Gamepad2 className="h-5 w-5" aria-hidden />}
      Join game · {mmss}
    </button>
  );
}
