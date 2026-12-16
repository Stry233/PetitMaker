import { useEffect, useState } from 'react';
import { loadStencilFonts, stencilFontsReady } from '../../../../editor/editing/generate/samples';

/** A null input needs no fonts; a replaced input cannot complete another card's readiness. */
export function useStencilFonts(text: string | null): boolean {
  const [loadedText, setLoadedText] = useState<string | null>(null);
  useEffect(() => {
    if (text === null || stencilFontsReady(text)) return;
    let dropped = false;
    void loadStencilFonts(text).then(() => { if (!dropped) setLoadedText(text); });
    return () => { dropped = true; };
  }, [text]);
  return text === null || loadedText === text || stencilFontsReady(text);
}
