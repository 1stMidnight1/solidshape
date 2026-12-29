import { useEffect, useRef, useState } from 'react';
import { hostApi, latency, type Stats } from './host';

/** How the host is doing, asked every two seconds while somebody looks. */
export function usePulse(on = true, doc: string | null = null): { stats: Stats | null; ping: number | null } {
  const [is, setIs] = useState<{ stats: Stats | null; ping: number | null }>({ stats: null, ping: null });
  const pings = useRef<number[]>([]);
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    let over = false;
    const ask = async () => {
      try {
        // The middle one of the last few; a single one says little.
        pings.current = [...pings.current, await latency()].slice(-5);
        const stats = await hostApi.stats(doc);
        if (!over) setIs({ stats, ping: [...pings.current].sort((a, b) => a - b)[Math.floor(pings.current.length / 2)] });
      } catch {
        if (!over) setIs({ stats: null, ping: null });
      }
      if (!over) timer = window.setTimeout(() => void ask(), 2000);
    };
    void ask();
    return () => {
      over = true;
      window.clearTimeout(timer);
    };
  }, [on, doc]);
  return is;
}
