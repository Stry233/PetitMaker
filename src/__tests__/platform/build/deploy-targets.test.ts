/**
 * Two deployments out of one repo. The facts that differ between them live in one table, because
 * the crawler-facing head and the in-app legal surfaces both read them and must not disagree about
 * which site they are.
 */
import { describe, it, expect } from 'vitest';
import { DEPLOY_TARGETS, targetById, type DeployTarget } from '../../../platform/build/deploy-targets';

const ALL: DeployTarget[] = Object.values(DEPLOY_TARGETS);

describe('every target', () => {
  it('has a distinct https origin with no trailing slash or path', () => {
    // Two sites sharing a canonical URL would compete for the same search results.
    const origins = ALL.map((t) => t.canonicalOrigin);
    expect(new Set(origins).size).toBe(origins.length);
    for (const o of origins) {
      expect(o).toMatch(/^https:\/\/[a-z0-9.-]+$/);
      expect(o.endsWith('/')).toBe(false);
    }
  });

});

describe('filing rows', () => {
  it('are absent on the global build, which has no filing to claim', () => {
    const g = DEPLOY_TARGETS.global;
    expect(g.icpNumber).toBeNull();
    expect(g.psbNumber).toBeNull();
    expect(g.icpUrl).toBeNull();
  });

  it('point at the official registry on the mainland build', () => {
    expect(DEPLOY_TARGETS.cn.icpUrl).toBe('https://beian.miit.gov.cn/');
  });
});

describe('targetById', () => {
  it('resolves the two ids', () => {
    expect(targetById('cn').id).toBe('cn');
    expect(targetById('global').id).toBe('global');
  });

  it('falls back to the GLOBAL build for anything unrecognized', () => {
    // The fallback must be the one that claims no filing: a typo in an env var must never make a
    // build assert a registration it does not have.
    for (const bad of [undefined, null, '', 'CN', 'zh', 'nonsense']) {
      expect(targetById(bad).id).toBe('global');
      expect(targetById(bad).icpNumber).toBeNull();
    }
  });
});
