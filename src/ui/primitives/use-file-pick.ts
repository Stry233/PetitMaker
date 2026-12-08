/*
 * Choosing a file without a field of its own: `pick` opens the system's chooser on a hidden input the
 * caller renders once (`<input {...input} />`, its test id beside), and a chosen file reaches `onFile`,
 * or every chosen file `onFiles`, whose chooser takes several. The input empties before each choosing,
 * so choosing the file just chosen again reports it again.
 */
import { useRef, type ChangeEvent } from 'react';

/** Whether a drag carries files, rather than text or an element dragged within the page. */
export function carriesFiles(e: { dataTransfer: DataTransfer | null }): boolean {
  return Array.from(e.dataTransfer?.types ?? []).includes('Files');
}

type PickHandler = { onFile: (file: File) => void; onFiles?: never } | { onFiles: (files: File[]) => void; onFile?: never };

export function useFilePick({ accept, onFile, onFiles }: { accept: string } & PickHandler) {
  const ref = useRef<HTMLInputElement>(null);
  const pick = (): void => {
    const el = ref.current;
    if (!el) return;
    el.value = '';
    el.click();
  };
  const input = {
    ref, type: 'file', hidden: true, accept, multiple: onFiles !== undefined,
    onChange: (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.currentTarget.files ?? []);
      if (files.length === 0) return;
      if (onFiles) onFiles(files);
      else onFile?.(files[0]!);
    },
  } as const;
  return { pick, input };
}
