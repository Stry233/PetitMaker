/**
 * What the frame needs from above it and from its edition: the assistant's panel and character, the
 * Help Center, the edition's windows and what only one edition carries. The frame ranks below all of
 * them, so it declares them here and the root that composes the app hands them over as it loads
 * (`app/EditorRoot.tsx`, from `app/edition-surfaces.tsx`, which a Lite build replaces with
 * `lite/edition-surfaces.tsx`). A page has one edition, so they are one page-wide registration; the
 * warm schedule and the `React.lazy` sites read them outside any render. A frame, or a part of it,
 * mounted with nothing handed throws.
 */
import type { ComponentType, RefObject } from 'react';
import type { CommandContext } from '../../editor/commands/types';

export interface EditionSurfaces {
  /** The frame's windows as the edition delivers them. */
  Windows: ComponentType;
  /** The assistant's character, standing over the frame at her seat. */
  CharacterHost: ComponentType<{
    /** Folded character seat. */
    entranceRef: RefObject<HTMLElement | null>;
    open: boolean;
    connected: boolean;
    hidden?: boolean;
    covered?: boolean;
    /** Character width before the first seat measurement. */
    size: number;
    onOpen?: () => void;
    onToggle?: () => void;
  }>;
  /** The assistant's panel in the dock, behind its own chunk where the edition has one. */
  PanelColumn: ComponentType<{ open: boolean; hosted?: boolean; veiled?: boolean }>;
  /** The Art style group the picture controls show; a surface mounting the controls hands it down. */
  StylizeEntry: ComponentType;
  /** The edition's own lazy chunks, for the warm schedule; an edition without one resolves to nothing. */
  loadPanelColumn: () => Promise<unknown>;
  loadStylizeWindow: () => Promise<unknown>;
  /** The edition's own first-use files for the warm schedule. */
  editionWarmFiles: () => readonly string[];
  useAssistantConnected: () => boolean;
  /** Whether an assistant job runs, re-read whenever the assistant session changes. */
  useAssistantJobRunning: () => boolean;
  /** The Help Center, which ranks above the frame. */
  loadHelpModal: () => Promise<{ HelpModal: ComponentType }>;
  loadWhatsThisLayer: () => Promise<{ WhatsThisLayer: ComponentType }>;
  loadHelpFactsAbove: NonNullable<CommandContext['helpFactsAbove']>;
  useContextHelp: () => void;
}

let handed: EditionSurfaces | null = null;

/** Hands the frame its edition's surfaces, before anything of the frame renders. */
export function handEditionSurfaces(surfaces: EditionSurfaces): void {
  handed = surfaces;
}

/** The surfaces the frame was handed. */
export function editionSurfaces(): EditionSurfaces {
  if (!handed) {
    throw new Error('The frame was mounted with no edition surfaces: hand them first (handEditionSurfaces, as ui/app/EditorRoot.tsx does)');
  }
  return handed;
}

export function useAssistantConnected(): boolean { return editionSurfaces().useAssistantConnected(); }
export function useAssistantJobRunning(): boolean { return editionSurfaces().useAssistantJobRunning(); }
export function useContextHelp(): void { editionSurfaces().useContextHelp(); }
