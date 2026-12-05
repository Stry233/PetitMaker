/**
 * The view folder layout and its engine boundaries.
 *
 * The root holds only the view seam; view-neutral code lives in a feature folder under `shared/`
 * and serves more than one view; the 2D view alone reaches PixiJS and the 3D view alone reaches
 * three.js, neither view imports the other, and each view's `geometry/` holds engine-free builders.
 * File names are kebab-case, React components excepted. Browser harnesses and Python tools name
 * view files by path, which the type-checker never sees, so every such path must still exist.
 */
import { describe, it, expect } from 'vitest';
import { join, relative } from 'node:path';
import { SRC, allSpecifiers, posix, resolveSpec, sourceFiles as listSources, sourceText } from '../_support/source-graph';

const PIXI = /^(?:pixi\.js(?:-legacy)?|@pixi\/)/;
const THREE = /^three(?:\/|$)/;
const sourceFiles = listSources();

/** Each import specifier of a source file, type-only ones included, with relative ones resolved to a
 *  src-relative path. */
const importsOf = (file: string): { spec: string; target: string | null }[] =>
  allSpecifiers(file).map((spec) => ({ spec, target: resolveSpec(file, spec) }));

const viewOf = (srcRel: string): 'map2d' | 'map3d' | null =>
  srcRel.startsWith('view/map2d/') ? 'map2d' : srcRel.startsWith('view/map3d/') ? 'map3d' : null;

describe('view structure', () => {

  it('the root, interaction and shared code import no engine and no view', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = posix(relative(SRC, file));
      if (!rel.startsWith('view/') || viewOf(rel)) continue;
      for (const { spec, target } of importsOf(file)) {
        if (PIXI.test(spec) || THREE.test(spec) || (target && viewOf(target))) offenders.push(`${rel} -> ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('only the 2D view imports PixiJS and only the 3D view imports three.js', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = posix(relative(SRC, file));
      const view = viewOf(rel);
      for (const { spec } of importsOf(file)) {
        if (PIXI.test(spec) && view !== 'map2d') offenders.push(`${rel} -> ${spec}`);
        if (THREE.test(spec) && view !== 'map3d') offenders.push(`${rel} -> ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('no view file branches on a concrete tool: a tool answers through its own hooks', () => {
    const offenders = sourceFiles
      .map((file) => posix(relative(SRC, file)))
      .filter((rel) => rel.startsWith('view/') && /\bToolType\.\w/.test(sourceText(join(SRC, rel))));
    expect(offenders).toEqual([]);
  });

  it('the 2D and 3D views never import each other', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = posix(relative(SRC, file));
      const view = viewOf(rel);
      if (!view) continue;
      for (const { spec, target } of importsOf(file)) {
        const other = target ? viewOf(target) : null;
        if (other && other !== view) offenders.push(`${rel} -> ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("each view's geometry folder imports no engine", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles) {
      const rel = posix(relative(SRC, file));
      if (!/^view\/map[23]d\/geometry\//.test(rel)) continue;
      for (const { spec } of importsOf(file)) if (PIXI.test(spec) || THREE.test(spec)) offenders.push(`${rel} -> ${spec}`);
    }
    expect(offenders).toEqual([]);
  });
});
