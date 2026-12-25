import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { LEGAL, memberUrl } from '../../legal/config';

// The public root documents: the facts they carry come from `legal/config.ts`, their links reach
// the documents the export ships, each Chinese edition keeps its English source's structure, and
// none promises what the project cannot keep.

const read = (p: string) => readFileSync(p, 'utf8');

/** The `##`/`###`/… headings in a markdown slice. */
const headingCount = (md: string) => (md.match(/^#{2,}\s/gm) ?? []).length;
const translatedHeadings = (md: string) => (md.match(/^#{2,}\s+.+$/gm) ?? []).every((h) => /[一-鿿]/.test(h));
const ROSTER = [...LEGAL.team, ...LEGAL.acknowledgements];
/** The line of a README's roster that shows `name`: the displayed name, since alt text carries the names too. */
const rosterCell = (readme: string, name: string) => readme.split('\n').find((line) => line.includes(`<b>${name}</b>`));
/** A README credits every member by name with their avatar, linked to their page where they have one. */
function expectRosterCredited(readme: string): void {
  for (const member of ROSTER) {
    const cell = rosterCell(readme, member.name);
    expect(cell, `${member.name} is not credited`).toBeDefined();
    expect(cell).toContain(`/src/assets/team/${member.profileId}.jpg"`);
    const url = memberUrl(member);
    if (url === null) expect(cell, `${member.name} has no page to link`).not.toMatch(/<a\b|href=/);
    else expect(cell).toContain(`<a href="${url}">`);
  }
  expect(readme).not.toContain('spm_id_from');
}

describe('SECURITY.md', () => {
  const SEC = read('SECURITY.md');

  it('reports to the security contact with the [SECURITY] subject prefix', () => {
    expect(SEC).toContain(LEGAL.securityContactEmail);
    expect(SEC).toContain('[SECURITY]');
  });

  it('promises no guaranteed response', () => {
    expect(SEC.toLowerCase()).not.toContain('guarantee');
  });

  it('carries the affiliation disclaimer naming miHoYo and HoYoverse', () => {
    expect(SEC).toContain('not affiliated');
    expect(SEC).toContain('miHoYo');
    expect(SEC).toContain('HoYoverse');
  });

  it('is the reporting policy and points to the threat model for the technical detail', () => {
    expect(SEC).not.toContain('## Technical threat model');
    expect(SEC).toContain('docs/THREAT_MODEL.md');
  });
});

describe('docs/THREAT_MODEL.md', () => {
  const TM = read('docs/THREAT_MODEL.md');

  it('opens with a single top-level title and points back to the reporting policy', () => {
    expect((TM.match(/^#\s/gm) ?? []).length).toBe(1);
    expect(TM).toContain('SECURITY.md');
  });
});

describe('docs/SECURITY.zh-CN.md', () => {
  const EN = read('SECURITY.md');
  const ZH = read('docs/SECURITY.zh-CN.md');

  it('reports to the same contact with the same subject prefix', () => {
    expect(ZH).toContain(LEGAL.securityContactEmail);
    expect(ZH).toContain('[SECURITY]');
  });

  it('keeps the English source heading for heading, each one translated', () => {
    expect(headingCount(ZH)).toBe(headingCount(EN));
    expect(headingCount(ZH)).toBeGreaterThan(0);
    expect(translatedHeadings(ZH)).toBe(true);
  });
});

describe('docs/ASSET_LICENSES.md', () => {
  const A = read('docs/ASSET_LICENSES.md');

  it('names the licence of each scope: code, original art, third-party assets', () => {
    expect(A).toContain('FSL-1.1-ALv2');
    expect(A).toContain('All Rights Reserved');
    expect(A).toContain('SIL Open Font License 1.1');
  });

  it('carries the affiliation disclaimer and the IP-request channel', () => {
    expect(A).toContain('not affiliated');
    expect(A).toContain('HoYoverse');
    expect(A).toContain('[IP]');
    expect(A).toContain(LEGAL.privacyContactEmail);
  });
});

describe('docs/ASSET_LICENSES.zh-CN.md', () => {
  const EN = read('docs/ASSET_LICENSES.md');
  const ZH = read('docs/ASSET_LICENSES.zh-CN.md');

  it('keeps the English source heading for heading, each one translated', () => {
    expect(headingCount(ZH)).toBe(headingCount(EN));
    expect(headingCount(ZH)).toBeGreaterThan(0);
    expect(translatedHeadings(ZH)).toBe(true);
  });

  it('keeps the licence names in English, which a reader matches against other documents', () => {
    for (const term of ['FSL-1.1-ALv2', 'All Rights Reserved', 'SIL Open Font License 1.1']) expect(ZH).toContain(term);
  });

  it('carries the affiliation disclaimer and the IP-request channel', () => {
    expect(ZH).toContain('米哈游');
    expect(ZH).toContain('HoYoverse');
    expect(ZH).toContain('[IP]');
    expect(ZH).toContain(LEGAL.privacyContactEmail);
  });
});

// The staged sections belong to the source checkout; the public snapshot ships released history.
const SOURCE_REPO = existsSync('scripts/internal');

describe.skipIf(!SOURCE_REPO)('the changelogs', () => {
  const EN = read('docs/CHANGELOG.md');
  const ZH = read('docs/CHANGELOG.zh-CN.md');
  // The staged section only: the Chinese file carries released history the English one keeps in
  // the public repository, so whole files differ.
  const staged = (md: string) => md.split(/^##\s/m).find((s) => /^\[(Unreleased|未发布)\]/.test(s)) ?? '';

  it('each carry the staged section the publish step rewrites into a release', () => {
    expect(EN).toMatch(/^##\s*\[Unreleased\]\s*$/m);
    expect(ZH).toMatch(/^##\s*\[未发布\]\s*$/m);
  });

  it('stage the same structure in both languages', () => {
    expect(headingCount(staged(ZH))).toBe(headingCount(staged(EN)));
  });

  it('hold no released section in English, so a first publish reads as one release', () => {
    expect(EN.match(/^##\s*\[\d/gm)).toBeNull();
  });
});

describe('CONTRIBUTING.md', () => {
  const C = read('CONTRIBUTING.md');

  it('requires DCO sign-off under the code licence', () => {
    expect(C).toContain('Developer Certificate of Origin');
    expect(C).toContain('git commit -s');
    expect(C).toContain('FSL-1.1-ALv2');
  });
});

describe('README.md', () => {
  const R = read('README.md');

  it('carries the affiliation disclaimer, the code licence and the contact', () => {
    expect(R).toContain('not affiliated');
    expect(R).toContain('HoYoverse');
    expect(R).toContain('FSL-1.1-ALv2');
    expect(R).toContain(LEGAL.privacyContactEmail);
  });

  it('links the legal documents and the Chinese README', () => {
    for (const target of ['./LICENSE', './SECURITY.md', './docs/ASSET_LICENSES.md', './docs/THIRD_PARTY_NOTICES.md',
      './CONTRIBUTING.md', './docs/CHANGELOG.md', './docs/README.zh-CN.md']) expect(R).toContain(`(${target})`);
  });

  it('credits the team and the acknowledged members by name, linked to their page where they have one', () => {
    expectRosterCredited(R);
  });
});

describe('docs/README.zh-CN.md', () => {
  const ZH = read('docs/README.zh-CN.md');

  it('carries the contact and the affiliation disclaimer', () => {
    expect(ZH).toContain(LEGAL.privacyContactEmail);
    expect(ZH).toContain('米哈游');
    expect(ZH).toContain('HoYoverse');
  });

  it('links the same documents as the English README, one folder deeper', () => {
    for (const target of ['../LICENSE', '../SECURITY.md', './ASSET_LICENSES.md', './THIRD_PARTY_NOTICES.md',
      '../CONTRIBUTING.md', './CHANGELOG.md']) expect(ZH).toContain(`(${target})`);
    expect(ZH).toContain('README.md');
  });

  it('credits the same members, linked to their page where they have one', () => {
    expectRosterCredited(ZH);
  });
});

describe('public docs never reference the internal tree', () => {
  const PUBLIC_DOCS = [
    'README.md',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'NOTICE',
    'docs/README.zh-CN.md',
    'docs/SECURITY.zh-CN.md',
    'docs/ASSET_LICENSES.md',
    'docs/ASSET_LICENSES.zh-CN.md',
    'docs/THIRD_PARTY_NOTICES.md',
    'docs/THREAT_MODEL.md',
    'docs/ARCHITECTURE.md',
    'docs/CHANGELOG.md',
    'docs/CHANGELOG.zh-CN.md',
  ];
  it.each(PUBLIC_DOCS)('%s names neither docs/internal nor scripts/internal', (f) => {
    const body = read(f);
    expect(body).not.toContain('docs/internal');
    expect(body).not.toContain('scripts/internal');
  });
});
