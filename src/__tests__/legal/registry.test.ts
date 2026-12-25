// @vitest-environment jsdom
import { illustrationProviderName, providerName } from '../../i18n/terms/providers';
import { describe, it, expect } from 'vitest';
import { DOCS, docBody, docNodes, localizeZhSlug } from '../../legal/registry';
import { DOC_IDS } from '../../legal/site-paths';
import type { DocId } from '../../state/slices/shell';
import type { Inline, MdNode } from '../../legal/markdown';
import { LEGAL, memberSite, memberUrl, type LegalConfig } from '../../legal/config';
import { agentProviderDisclosureList, illustrationProviderDisclosureList } from '../../legal/provider-disclosure';
import { PROVIDER_IDS, PROVIDER_META } from '../../agent/providers/defaults';
import { DISCLOSED_PROVIDERS } from '../../agent/providers/disclosed';
import { STYLIZE_PROVIDERS } from '../../pipelines/stylize/providers';
import { en as enStrings } from '../../i18n/locales/en';
import { zh as zhStrings } from '../../i18n/locales/zh';
import { parseLegalMarkdown } from '../../legal/markdown';
import { renderedLink } from '../_support/legal-links';
import { renderHtml } from '../../legal/markdown-html';
import { APP_NAME } from '../../i18n/terms/brand';

/** The rosters the privacy policy discloses, as its readers hand them in. */
const DISCLOSED = DISCLOSED_PROVIDERS;

const TERMS_SECTIONS_EN = [
  "Scope and Definitions",
  "Reading and Acceptance",
  "Service Description",
  "AI Features, Keys and Fees",
  "Content Rules and User Responsibility",
  "Creative Rights and Asset Use",
  "Exports, Sharing and Recoverable Data",
  "Service Changes and Discontinuation",
  "Saving and Backups",
  "Functional Limits and Warranties",
  "Allocation and Limitation of Liability",
  "Statutory Rights",
  "Content and Intellectual-Property Complaints",
  "Governing Law and Disputes",
  "Relationship Between Documents",
  "Severability",
  "Exercise of Rights",
  "Changes of Operator",
  "Notices and Contact",
  "Language and Interpretation",
  "Updates to These Terms",
];

const TERMS_SECTIONS_ZH = [
  "适用范围与用语",
  "阅读与接受",
  "本工具提供什么",
  "AI 功能、密钥与费用",
  "内容规范与使用责任",
  "作品权利与素材使用",
  "导出、分享与可恢复数据",
  "服务变化与停止提供",
  "保存与备份",
  "功能局限与保证",
  "责任分担与限制",
  "法定权利",
  "内容问题与知识产权投诉",
  "适用法律与争议处理",
  "文件之间的关系",
  "部分条款无效",
  "权利的行使",
  "运营主体变化",
  "通知与联系",
  "语言与解释",
  "条款更新",
];

const PRIVACY_SECTIONS_EN = [
  "Scope",
  "How Information Is Used",
  "Information Stored in Your Browser",
  "Exported Files and Content Checks",
  "Clearing Local Data",
  "Online AI and Model Information",
  "API-Key Storage and Protection",
  "Site Visits, Logs and Analytics",
  "Where Information May Be Processed",
  "Retention",
  "Content Checks and Automated Processing",
  "Your Choices and Rights",
  "Minors",
  "Security Measures and Incident Handling",
  "Policy Updates",
  "Contact and Complaints",
];

const PRIVACY_SECTIONS_ZH = [
  "适用范围",
  "信息处理方式",
  "保存在浏览器中的信息",
  "导出文件与内容检查",
  "清除本地数据",
  "在线 AI 与模型信息服务",
  "API 密钥的保存与保护",
  "网站访问、日志与数据分析",
  "信息可能在哪里处理",
  "保留期限",
  "内容检查与自动化处理",
  "您的选择与权利",
  "未成年人",
  "安全措施与事件处理",
  "政策更新",
  "联系与投诉",
];

const ABOUT_SECTIONS_EN = ["The Team", "Acknowledgements", "Using and Saving Your Work", "Fan-Project Disclosure", "Operator and Filing Information", "Support the Project"];
const ABOUT_SECTIONS_ZH = ["团队", "鸣谢", "使用与保存", "同人项目说明", "运营与备案", "支持项目"];

const CONTACT_SECTIONS_EN = ["Questions and Suggestions", "Security Reports", "Asset Permission and IP Complaints", "Content-Check Feedback", "Privacy Requests", "Community Updates"];
const CONTACT_SECTIONS_ZH = ["使用问题与建议", "安全漏洞", "素材授权与知识产权投诉", "内容检查反馈", "隐私请求", "社区动态"];

/** The headings each document must keep, per language; English-only documents list no Chinese. */
const REQUIRED_HEADINGS: Record<DocId, { en: string[]; zh: string[] }> = {
  privacy: { en: PRIVACY_SECTIONS_EN, zh: PRIVACY_SECTIONS_ZH },
  terms: { en: TERMS_SECTIONS_EN, zh: TERMS_SECTIONS_ZH },
  license: { en: ['Functional Source License'], zh: [] },
  'third-party': { en: ['Third-Party Notices'], zh: [] },
  'asset-licenses': { en: ['Asset Licenses'], zh: ['素材许可与来源'] },
  about: { en: ABOUT_SECTIONS_EN, zh: ABOUT_SECTIONS_ZH },
  security: { en: ['Security Policy'], zh: ['安全政策'] },
  contact: { en: CONTACT_SECTIONS_EN, zh: CONTACT_SECTIONS_ZH },
  changelog: { en: ['Changelog'], zh: ['更新日志'] },
};

// Every doc and language resolves fully: no `{...}` token is left for a later substitution.
const DEFERRED_TOKENS: string[] = [];

function unresolvedTokens(body: string): string[] {
  const matches = body.match(/\{[a-zA-Z-]+\}/g) ?? [];
  return matches.map((m) => m.slice(1, -1));
}

describe('DOCS registry', () => {
  it('has an entry for every DocId with matching id/slug', () => {
    for (const id of DOC_IDS) {
      const meta = DOCS[id];
      expect(meta).toBeDefined();
      expect(meta.id).toBe(id);
      expect(meta.slug.length).toBeGreaterThan(0);
      expect(meta.titleKey.length).toBeGreaterThan(0);
    }
  });

  it('every DocId resolves a non-empty en source', () => {
    for (const id of DOC_IDS) {
      expect(DOCS[id].source.en.trim().length).toBeGreaterThan(0);
    }
  });

  it('zh source is present exactly for the docs that carry a zh companion', () => {
    const zhDocs: DocId[] = ['privacy', 'terms', 'about', 'security', 'contact', 'asset-licenses', 'changelog'];
    const enOnlyDocs: DocId[] = ['license', 'third-party'];

    for (const id of zhDocs) {
      expect(DOCS[id].source.zh, `${id} should carry a zh source`).not.toBeNull();
      expect((DOCS[id].source.zh ?? '').trim().length).toBeGreaterThan(0);
    }
    for (const id of enOnlyDocs) {
      expect(DOCS[id].source.zh, `${id} should be en-only`).toBeNull();
    }
  });

  // A link the sanitizer strips renders as dead plain text (e.g. a dot-relative `./SECURITY.md`).
  it('no doc body (any language) carries a link the parser strips', () => {
    // The inline tokenizer's link grammar (one level of balanced parens).
    const LINK_RE = /\[([^\]]*)\]\(((?:[^()]|\([^()]*\))*)\)/g;
    const offenders: string[] = [];
    for (const id of DOC_IDS) {
      const langs: Array<'en' | 'zh'> = DOCS[id].source.zh ? ['en', 'zh'] : ['en'];
      for (const lang of langs) {
        const body = docBody(id, lang, LEGAL, DISCLOSED);
        LINK_RE.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = LINK_RE.exec(body)) !== null) {
          const href = m[2] ?? '';
          if (renderedLink(href) === null) {
            offenders.push(`${id}.${lang}: [${m[1]}](${href})`);
          }
        }
      }
    }
    expect(offenders, `these links are stripped by the parser and render dead:\n${offenders.join('\n')}`).toEqual(
      [],
    );
  });

  it('privacy and terms state an effective date and policy version; others do not', () => {
    expect(DOCS.privacy.dated).toBe(true);
    expect(DOCS.terms.dated).toBe(true);
    for (const id of DOC_IDS.filter((i) => i !== 'privacy' && i !== 'terms')) {
      expect(DOCS[id].dated).toBe(false);
    }
  });

  it('terms lists all twenty-one §9 section markers, found in order in both languages', () => {
    const { en, zh } = REQUIRED_HEADINGS.terms;
    expect(en.length).toBe(21);
    expect(zh.length).toBe(21);

    const enBody = docBody('terms', 'en', LEGAL);
    const zhBody = docBody('terms', 'zh', LEGAL);

    // Matched at heading lines only: a section name recurs in prose (a Definitions entry, a
    // cross-reference), so a bare `indexOf` could find an out-of-order occurrence.
    const headingIdx = (body: string, token: string): number => {
      let offset = 0;
      for (const line of body.split('\n')) {
        if (/^#{2,4}\s/.test(line) && line.includes(token)) return offset;
        offset += line.length + 1;
      }
      return -1;
    };

    let cursor = -1;
    for (const token of en) {
      const idx = headingIdx(enBody, token);
      expect(idx, `"${token}" missing from terms.en`).toBeGreaterThan(cursor);
      cursor = idx;
    }
    cursor = -1;
    for (const token of zh) {
      const idx = headingIdx(zhBody, token);
      expect(idx, `"${token}" missing from terms.zh`).toBeGreaterThan(cursor);
      cursor = idx;
    }
  });

  it('privacy headings are found in both language bodies', () => {
    const { en, zh } = REQUIRED_HEADINGS.privacy;
    expect(en.length).toBeGreaterThan(0);
    expect(zh.length).toBeGreaterThan(0);

    const enBody = docBody('privacy', 'en', LEGAL, DISCLOSED);
    const zhBody = docBody('privacy', 'zh', LEGAL, DISCLOSED);
    for (const token of en) expect(enBody).toContain(token);
    for (const token of zh) expect(zhBody).toContain(token);
  });

  it('every other doc keeps its required headings in its en body (zh only when present)', () => {
    for (const id of DOC_IDS.filter((i) => i !== 'privacy' && i !== 'terms')) {
      const requiredTokens = REQUIRED_HEADINGS[id];
      const enBody = docBody(id, 'en', LEGAL, DISCLOSED);
      for (const token of requiredTokens.en) expect(enBody).toContain(token);

      if (DOCS[id].source.zh !== null) {
        const zhBody = docBody(id, 'zh', LEGAL, DISCLOSED);
        for (const token of requiredTokens.zh) expect(zhBody).toContain(token);
      } else {
        expect(requiredTokens.zh).toEqual([]);
      }
    }
  });
});

describe('docBody — token substitution', () => {
  it('substitutes {app} with the locale brand name', () => {
    const en = docBody('privacy', 'en', LEGAL, DISCLOSED);
    const zh = docBody('privacy', 'zh', LEGAL, DISCLOSED);
    expect(en).toContain(APP_NAME);
    expect(zh).toContain('谷地工坊');
    expect(en).not.toContain('{app}');
    expect(zh).not.toContain('{app}');
  });

  it('substitutes {email}/{securityEmail} with the configured contact addresses', () => {
    const body = docBody('contact', 'en', LEGAL);
    expect(body).toContain(LEGAL.privacyContactEmail);
    expect(body).toContain(LEGAL.securityContactEmail);
    expect(body).not.toContain('{email}');
    expect(body).not.toContain('{securityEmail}');
  });

  it('links the QQ channel number to its page on pd.qq.com in both languages', () => {
    for (const lang of ['en', 'zh'] as const) {
      const body = docBody('contact', lang, LEGAL);
      expect(body).toContain(`[${LEGAL.qqFeedbackChannel}](https://pd.qq.com/g/${LEGAL.qqFeedbackChannel})`);
      expect(body).not.toContain('{qqFeedbackChannelUrl}');
    }
  });

  // The static page's `updatedLineHtml` and the in-app footer (`legal.updated`) emit the date stamp,
  // so a body that authored it would show it twice (build-pages.test.ts covers the emitted stamp).
  it('does not author {effectiveDate}/{policyVersion} into the body (emitted programmatically instead)', () => {
    for (const id of ['privacy', 'terms'] as DocId[]) {
      for (const lang of ['en', 'zh'] as const) {
        const body = docBody(id, lang, LEGAL, DISCLOSED);
        expect(body, `${id}.${lang} must not carry the effectiveDate stamp in-body`).not.toContain('{effectiveDate}');
        expect(body, `${id}.${lang} must not carry the policyVersion stamp in-body`).not.toContain('{policyVersion}');
      }
    }
  });

  it('substitutes {operator} from the operator name in each language, and {origin}', () => {
    const { en: enName, zh: zhName } = LEGAL.operatorName;

    const en = docBody('about', 'en', LEGAL);
    expect(en).not.toContain('{operator}');
    expect(en).toContain(enName);
    expect(en).not.toContain('operator identification pending');

    const zh = docBody('about', 'zh', LEGAL);
    expect(zh).toContain(zhName);
    expect(zh).not.toContain('运营主体待确定');

    const privacy = docBody('privacy', 'en', LEGAL, DISCLOSED);
    expect(privacy).not.toContain('{origin}');
  });

  it('resolves {providers} in privacy and {team} in about; no token stays deferred', () => {
    const privacy = docBody('privacy', 'en', LEGAL, DISCLOSED);
    expect(privacy).not.toContain('{providers}');
    expect(privacy).not.toContain('{deployment-facts}');

    for (const lang of ['en', 'zh'] as const) {
      const about = docBody('about', lang, LEGAL);
      expect(about, `about.${lang} left {team} unresolved`).not.toContain('{team}');
      for (const member of LEGAL.team) {
        expect(about, `about.${lang} missing team member ${member.name}`).toContain(member.name);
      }
    }
  });

  it('a zh-null doc falls back to its en body when zh is requested', () => {
    const en = docBody('third-party', 'en', LEGAL);
    const zh = docBody('third-party', 'zh', LEGAL);
    expect(zh).toBe(en);
  });

  it('leaves no unresolved {...} tokens beyond the deferred allowlist', () => {
    for (const id of DOC_IDS) {
      for (const lang of ['en', 'zh'] as const) {
        const body = docBody(id, lang, LEGAL, DISCLOSED);
        const unresolved = unresolvedTokens(body).filter((t) => !DEFERRED_TOKENS.includes(t));
        expect(unresolved, `${id}/${lang} left unresolved tokens`).toEqual([]);
      }
    }
  });

  it('the retired {deployment-facts} token appears in no document (any language)', () => {
    for (const id of DOC_IDS) {
      for (const lang of ['en', 'zh'] as const) {
        if (lang === 'zh' && DOCS[id].source.zh === null) continue;
        expect(docBody(id, lang, LEGAL, DISCLOSED)).not.toContain('{deployment-facts}');
      }
    }
  });
});

// A zh reader stays in Chinese across cross-doc links: a slug with a zh page routes to /zh/<slug>;
// links to en-only docs and en rendering stay untouched.
describe('zh slug localization (docNodes / localizeZhSlug)', () => {
  function linkHrefs(nodes: MdNode[]): string[] {
    const out: string[] = [];
    const visitInline = (i: Inline) => {
      if (i.t === 'link') out.push(i.href);
    };
    for (const n of nodes) {
      switch (n.t) {
        case 'h':
        case 'p':
          n.children.forEach(visitInline);
          break;
        case 'ul':
        case 'ol':
          n.items.forEach((item) => item.forEach(visitInline));
          break;
        case 'blockquote':
          n.children.forEach((line) => line.forEach(visitInline));
          break;
        case 'table':
          n.header.forEach((c) => c.forEach(visitInline));
          n.rows.forEach((r) => r.forEach((c) => c.forEach(visitInline)));
          break;
      }
    }
    return out;
  }

  it('localizeZhSlug maps zh-capable slugs, preserves fragments, leaves others alone', () => {
    expect(localizeZhSlug('/privacy')).toBe('/zh/privacy');
    expect(localizeZhSlug('/security')).toBe('/zh/security');
    expect(localizeZhSlug('/terms#changes')).toBe('/zh/terms#changes');
    expect(localizeZhSlug('/asset-licenses')).toBe('/zh/asset-licenses');
    expect(localizeZhSlug('/changelog')).toBe('/zh/changelog');
    expect(localizeZhSlug('/license')).toBe('/license');
    expect(localizeZhSlug('#section')).toBe('#section');
    expect(localizeZhSlug('/zh/privacy')).toBe('/zh/privacy');
  });

  it('zh doc bodies render /zh/ hrefs for cross-doc slug links', () => {
    for (const id of ['about', 'terms', 'contact'] as DocId[]) {
      const nodes = docNodes(id, 'zh', LEGAL, 'T', DISCLOSED);
      const hrefs = linkHrefs(nodes);
      const rootRelative = hrefs.filter((h) => h.startsWith('/') && !h.startsWith('/zh/'));
      for (const h of rootRelative) {
        expect(
          ['/license', '/third-party-notices'].some((p) => h.startsWith(p)),
          `${id}.zh link ${h} should have been localized to /zh/`,
        ).toBe(true);
      }
      expect(hrefs.some((h) => h.startsWith('/zh/')), `${id}.zh should carry a /zh/ cross-doc link`).toBe(true);
    }
  });

  it('en doc rendering is NOT localized', () => {
    const nodes = docNodes('about', 'en', LEGAL, 'T');
    const hrefs = linkHrefs(nodes);
    expect(hrefs.some((h) => h.startsWith('/zh/'))).toBe(false);
  });
});

// Factual anchors for material privacy disclosures beyond the required headings.
describe('privacy — required substance tokens', () => {
  const PRIVACY_TOKENS_EN = [
      "Maps are edited and saved in the current browser",
      "whether an image includes a PetitGlyph ribbon",
      "Turning off Show annotations does not remove annotations from the PetitGlyph ribbon",
      "After you submit or resume a task",
      "cannot establish these conditions from a key alone",
      "malicious extensions, a compromised device",
      "A minor may connect an AI service only if",
      "We will provide separate notice or obtain consent where required",
      "Depending on applicable law",
      "This does not clear downloaded files"
  ];

  const PRIVACY_TOKENS_ZH = [
      "地图在当前浏览器中编辑和保存",
      "「分享图片」会包含 PetitGlyph 地图码",
      "关闭「显示标注」",
      "提交或恢复任务",
      "无法仅凭密钥",
      "恶意扩展",
      "未成年人连接 AI 服务时",
      "需要单独告知或取得同意",
      "适用法律",
      "此操作不清除已下载文件"
  ];

  it('carries every en substance token', () => {
    const body = docBody('privacy', 'en', LEGAL, DISCLOSED);
    for (const token of PRIVACY_TOKENS_EN) {
      expect(body, `privacy.en missing "${token}"`).toContain(token);
    }
  });

  it('carries every zh substance token', () => {
    const body = docBody('privacy', 'zh', LEGAL, DISCLOSED);
    for (const token of PRIVACY_TOKENS_ZH) {
      expect(body, `privacy.zh missing "${token}"`).toContain(token);
    }
  });

  it('renders the AI-provider disclosure as a markdown list', () => {
    const en = docBody('privacy', 'en', LEGAL, DISCLOSED);
    for (const entry of agentProviderDisclosureList(DISCLOSED.agent, 'en')) {
      expect(en, `privacy.en missing provider entry "${entry}"`).toContain(`- ${entry}`);
    }
    for (const entry of illustrationProviderDisclosureList(DISCLOSED.illustration, 'en')) {
      expect(en, `privacy.en missing illustration provider entry "${entry}"`).toContain(`- ${entry}`);
    }
    expect(en).toContain(`offers ${agentProviderDisclosureList(DISCLOSED.agent, 'en').length} connection options`);
    expect(en).toContain(`offers ${illustrationProviderDisclosureList(DISCLOSED.illustration, 'en').length} connection options`);

    const zh = docBody('privacy', 'zh', LEGAL, DISCLOSED);
    expect(zh).toContain(`提供 ${agentProviderDisclosureList(DISCLOSED.agent, 'zh').length} 种连接选项`);
    expect(zh).toContain(`提供 ${illustrationProviderDisclosureList(DISCLOSED.illustration, 'zh').length} 种连接选项`);
  });
});

// Deployment, mail, backend, and operator facts must remain explicit in the rendered policy.
describe('privacy — deployment-facts disclosure (§8)', () => {
  const DEPLOY_TOKENS_EN = [
      "Cloudflare",
      "Workers static asset hosting",
      "does not use Cloudflare's China Network",
      "Microsoft Outlook",
      "no separate application-log service that receives maps",
      "the tool's operator"
  ];
  const DEPLOY_TOKENS_ZH = [
      "Cloudflare",
      "Workers 静态资源托管",
      "未使用 Cloudflare 中国网络",
      "微软 Outlook",
      "应用日志",
      "本工具的运营方"
  ];

  it('en carries every deployment fact', () => {
    const body = docBody('privacy', 'en', LEGAL, DISCLOSED);
    for (const token of DEPLOY_TOKENS_EN) expect(body, `privacy.en missing "${token}"`).toContain(token);
  });

  it('zh carries every deployment fact', () => {
    const body = docBody('privacy', 'zh', LEGAL, DISCLOSED);
    for (const token of DEPLOY_TOKENS_ZH) expect(body, `privacy.zh missing "${token}"`).toContain(token);
  });
});

// Factual anchors for material terms beyond the required headings.
describe('terms — required substance tokens', () => {
  const TERMS_TOKENS_EN = [
      "Scope and Definitions",
      "free",
      "browser",
      "API key you are entitled to use",
      "account, region, age and permitted-use requirements",
      "Content Rules and User Responsibility",
      "You retain the rights you lawfully hold in your original contributions",
      "recover its map and planning annotations",
      "discontinue",
      "backups",
      "available",
      "Where applicable law permits such a limitation",
      "consumer",
      "applicable law",
      "Updates to These Terms",
      "Mandatory applicable law prevails",
      "mandatory consumer protections",
      "parent or guardian",
      "unofficial",
      "miHoYo",
      "HoYoverse",
      "cannot lawfully be limited",
      "[IP]"
  ];

  const TERMS_TOKENS_ZH = [
      "适用范围",
      "免费",
      "浏览器",
      "有权使用的 API 密钥",
      "账户、地区、年龄和使用范围的要求",
      "内容规范与使用责任",
      "您对原创贡献依法享有的权利",
      "还原地图及规划标注",
      "停止提供",
      "备份",
      "实际可用",
      "在适用法律允许约定限制的范围内",
      "消费者",
      "适用法律",
      "条款更新",
      "以该规定为准",
      "其他不可排除的权利",
      "监护人的指导和同意",
      "非官方",
      "米哈游",
      "HoYoverse",
      "依法不得限制的责任",
      "[IP]"
  ];

  it('carries every en substance token', () => {
    const body = docBody('terms', 'en', LEGAL);
    for (const token of TERMS_TOKENS_EN) {
      expect(body, `terms.en missing "${token}"`).toContain(token);
    }
  });

  it('carries every zh substance token', () => {
    const body = docBody('terms', 'zh', LEGAL);
    for (const token of TERMS_TOKENS_ZH) {
      expect(body, `terms.zh missing "${token}"`).toContain(token);
    }
  });

  it('names no specific AI-provider brand (that disclosure lives in the privacy policy)', () => {
    for (const lang of ['en', 'zh'] as const) {
      const body = docBody('terms', lang, LEGAL);
      for (const id of PROVIDER_IDS) {
        if (id === 'custom') continue;
        expect(body, `terms.${lang} must not name provider "${id}"`).not.toContain(
          PROVIDER_META[id].name,
        );
      }
    }
  });
});

// The rendered About document retains its mission, technology, ownership, and filing facts.
describe('about — required substance tokens', () => {
  const ABOUT_TOKENS_EN = [
      "unofficial",
      "in your browser",
      "use the game itself as the final reference",
      "export a JSON save",
      "not affiliated with",
      "miHoYo",
      "HoYoverse",
      "applicable registration numbers it has obtained"
  ];

  const ABOUT_TOKENS_ZH = [
      "非官方",
      "浏览器",
      "搭建时请以游戏为准",
      "导出 JSON 存档",
      "无隶属关系",
      "米哈游",
      "HoYoverse",
      "已取得且适用于本站的备案信息"
  ];

  it('carries every en substance token', () => {
    const body = docBody('about', 'en', LEGAL);
    for (const token of ABOUT_TOKENS_EN) {
      expect(body, `about.en missing "${token}"`).toContain(token);
    }
  });

  it('carries every zh substance token', () => {
    const body = docBody('about', 'zh', LEGAL);
    for (const token of ABOUT_TOKENS_ZH) {
      expect(body, `about.zh missing "${token}"`).toContain(token);
    }
  });
});

// Contact routes by purpose (GitHub and email, [SECURITY], [IP], the Bilibili spaces) and states the
// 14-day response aim, in both languages.
describe('contact — required substance tokens', () => {
  const CONTACT_TOKENS_EN = [
    '[SECURITY]',
    '[IP]',
    'GitHub',
    'Bilibili',
    '14',
    'aim to respond',
    LEGAL.privacyContactEmail,
  ];

  const CONTACT_TOKENS_ZH = [
    '[SECURITY]',
    '[IP]',
    'GitHub',
    '哔哩哔哩',
    '14',
    '目标',
    LEGAL.privacyContactEmail,
  ];

  it('carries every en substance token', () => {
    const body = docBody('contact', 'en', LEGAL);
    for (const token of CONTACT_TOKENS_EN) {
      expect(body, `contact.en missing "${token}"`).toContain(token);
    }
  });

  it('carries every zh substance token', () => {
    const body = docBody('contact', 'zh', LEGAL);
    for (const token of CONTACT_TOKENS_ZH) {
      expect(body, `contact.zh missing "${token}"`).toContain(token);
    }
  });

  it('names each team member, linked to their page where they have one', () => {
    for (const lang of ['en', 'zh'] as const) {
      const body = docBody('contact', lang, LEGAL);
      for (const member of LEGAL.team) {
        expect(body, `contact.${lang} missing ${member.name}`).toContain(member.name);
        const url = memberUrl(member);
        if (url !== null) expect(body, `contact.${lang} missing ${url}`).toContain(url);
      }
    }
  });
});

describe('a credited person without a page of their own', () => {
  type Member = LegalConfig['team'][number];
  const noPage: Member = { name: 'Sam Roe', sort: 'samroe', profileId: 'samroe', home: 'none' };
  const linked: Member = { name: 'Jane Doe', sort: 'janedoe', profileId: '101' };
  const cfg: LegalConfig = { ...LEGAL, team: [linked, noPage], acknowledgements: [noPage, linked] };
  /** The lines of a document's body that name `member`. */
  const linesNaming = (id: 'about' | 'contact', lang: 'en' | 'zh', member: Member) =>
    docBody(id, lang, cfg).split('\n').filter((line) => line.includes(member.name));

  it('has no address and no site, where a member with a page has both', () => {
    expect(memberUrl(noPage)).toBeNull();
    expect(memberSite(noPage, 'en')).toBeNull();
    expect(memberSite(noPage, 'zh')).toBeNull();
    expect(memberUrl(linked)).toBe('https://space.bilibili.com/101');
    expect(memberSite(linked, 'en')).toBe('Bilibili');
  });

  it('is named in both rosters of the About document, with no link', () => {
    for (const lang of ['en', 'zh'] as const) {
      const rows = linesNaming('about', lang, noPage);
      expect(rows, `about.${lang}`).toHaveLength(2);
      for (const row of rows) expect(row).not.toMatch(/\]\(|https?:|null/);
      for (const row of linesNaming('about', lang, linked)) expect(row).toContain('(https://space.bilibili.com/101)');
    }
  });

  it('is named in the Contact document, with no link', () => {
    for (const lang of ['en', 'zh'] as const) {
      const rows = linesNaming('contact', lang, noPage);
      expect(rows, `contact.${lang}`).toHaveLength(1);
      expect(rows[0]).not.toMatch(/\]\(|https?:|null/);
      expect(rows[0]!.trim().endsWith(noPage.name)).toBe(true);
    }
  });
});

// The disclosure is derived from the provider registry so every reachable provider is represented.
describe('provider disclosure lists', () => {
  it('represents every provider id in src/agent/providers/defaults.ts', () => {
    const list = agentProviderDisclosureList(DISCLOSED.agent, 'en');
    for (const id of PROVIDER_IDS) {
      if (id === 'custom') {
        expect(
          list.some((entry) => /custom endpoint/i.test(entry)),
          'custom endpoints must be disclosed',
        ).toBe(true);
      } else {
        expect(
          list.some((entry) => entry.includes(PROVIDER_META[id].name)),
          `provider "${id}" (${PROVIDER_META[id].name}) must be disclosed`,
        ).toBe(true);
      }
    }
  });

  it('has exactly one entry per selectable provider', () => {
    expect(agentProviderDisclosureList(DISCLOSED.agent, 'en')).toHaveLength(PROVIDER_IDS.length);
  });

  it('uses the same localized provider names as the interface', () => {
    for (const lang of ['en', 'zh'] as const) {
      const strings: Readonly<Record<string, string>> = lang === 'zh' ? zhStrings : enStrings;
      const list = agentProviderDisclosureList(DISCLOSED.agent, lang);
      const ids = PROVIDER_IDS.filter(id => id !== 'custom');
      expect(list.slice(0, -1)).toEqual(ids.map(id => providerName(id, key => strings[key] ?? key)));
    }
    expect(agentProviderDisclosureList(DISCLOSED.agent, 'zh')).toContain('豆包');
    expect(agentProviderDisclosureList(DISCLOSED.agent, 'zh')).toContain('月之暗面');
    expect(agentProviderDisclosureList(DISCLOSED.agent, 'zh')).not.toContain('Doubao');
    expect(agentProviderDisclosureList(DISCLOSED.agent, 'zh').slice(-1)[0]).not.toBe(agentProviderDisclosureList(DISCLOSED.agent, 'en').slice(-1)[0]);
  });

  it('derives the illustration list from its provider registry and locale labels', () => {
    const en = illustrationProviderDisclosureList(DISCLOSED.illustration, 'en');
    const zh = illustrationProviderDisclosureList(DISCLOSED.illustration, 'zh');
    expect(en).toHaveLength(STYLIZE_PROVIDERS.length);
    expect(zh).toHaveLength(STYLIZE_PROVIDERS.length);
    for (const [index, provider] of STYLIZE_PROVIDERS.entries()) {
      if (provider.id === 'custom') {
        expect(en[index]).toMatch(/custom endpoint/i);
        expect(zh[index]).toContain('自定义端点');
      } else {
        const name = (table: Readonly<Record<string, string>>) => illustrationProviderName(provider.id, (key) => table[key] ?? key);
        expect(en[index]).toBe(name(enStrings));
        expect(zh[index]).toBe(name(zhStrings));
      }
    }
  });
});

// The docs use GitHub-style in-doc anchors ([Share Images](#share-images)), which are dead unless the
// emitter gives the heading an `id`.
function internalFragmentHrefs(html: string): string[] {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  return Array.from(doc.querySelectorAll('a[href^="#"]')).map((a) => (a.getAttribute('href') ?? '').slice(1));
}

function headingIds(html: string): Set<string> {
  const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
  const ids = new Set<string>();
  doc.querySelectorAll('h1, h2, h3, h4').forEach((h) => {
    const id = h.getAttribute('id');
    if (id) ids.add(id);
  });
  return ids;
}

describe('internal anchor links resolve to a real heading id (every doc x language)', () => {
  const ALL_IDS: DocId[] = [
    'privacy',
    'terms',
    'license',
    'third-party',
    'asset-licenses',
    'about',
    'security',
    'contact',
    'changelog',
  ];

  for (const id of ALL_IDS) {
    for (const lang of ['en', 'zh'] as const) {
      if (lang === 'zh' && DOCS[id].source.zh === null) continue;

      it(`${id}/${lang}: every #fragment href matches a rendered heading id`, () => {
        const html = renderHtml(parseLegalMarkdown(docBody(id, lang, LEGAL, DISCLOSED)));
        const hrefs = internalFragmentHrefs(html);
        const ids = headingIds(html);
        for (const href of hrefs) {
          expect(ids.has(href), `${id}/${lang}: #${href} has no matching heading id (dead anchor)`).toBe(true);
        }
      });
    }
  }
});

// A URL or email address outside any `<a>` renders as dead text. One that is a link's own label (a
// Bilibili space link, an `{email}` token substituted as `[addr](mailto:addr)`) is skipped with its `<a>`.
describe('link hygiene: no bare URL or bare email outside a link (every doc x language)', () => {
  const BARE_URL_RE = /https?:\/\/[^\s<>]+/g;
  // local@domain.tld; version strings and file paths never contain '@'.
  const BARE_EMAIL_RE = /[A-Za-z0-9][A-Za-z0-9._%+-]*@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;

  function nonLinkText(html: string): string {
    const doc = new DOMParser().parseFromString(`<!doctype html><html><body>${html}</body></html>`, 'text/html');
    const parts: string[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === node.TEXT_NODE) {
        parts.push(node.textContent ?? '');
        return;
      }
      if (node.nodeType === node.ELEMENT_NODE && (node as Element).tagName === 'A') return;
      node.childNodes.forEach(walk);
    };
    doc.body.childNodes.forEach(walk);
    return parts.join('\n');
  }

  // Two exceptions this project does not author: the license is the FSL-1.1-ALv2 text byte-exact
  // (license-files.test.ts), and the third-party dependency table is generated by
  // scripts/license-audit-core.mts; the hand-written Fonts section below that table is still scanned.
  function scannableText(id: DocId, lang: 'en' | 'zh'): string {
    const html = renderHtml(parseLegalMarkdown(docBody(id, lang, LEGAL, DISCLOSED)));
    if (id === 'license') return '';
    if (id === 'third-party') return nonLinkText(html.replace(/<div class="tbl">[\s\S]*?<\/div>/, ''));
    return nonLinkText(html);
  }

  for (const id of DOC_IDS) {
    for (const lang of ['en', 'zh'] as const) {
      if (lang === 'zh' && DOCS[id].source.zh === null) continue;

      it(`${id}/${lang}: no bare http(s) URL or bare email in rendered plain text`, () => {
        const text = scannableText(id, lang);
        const urls = text.match(BARE_URL_RE) ?? [];
        const emails = text.match(BARE_EMAIL_RE) ?? [];
        expect(urls, `${id}/${lang} has bare URL(s) rendered as dead text: ${urls.join(', ')}`).toEqual([]);
        expect(emails, `${id}/${lang} has bare email(s) rendered as dead text: ${emails.join(', ')}`).toEqual([]);
      });
    }
  }
});

// Contact restates the four required elements of the Terms' IP complaints section; an edit to one
// must carry to the other.
describe('IP-elements sync guard: contact mirrors terms required elements', () => {
  const IP_ELEMENTS_EN = [
      "location",
      "basis of your rights",
      "contact information",
      "truthful and accurate"
  ];

  const IP_ELEMENTS_ZH = [
      "位置",
      "权利依据",
      "联系方式",
      "真实、准确"
  ];

  it('en: terms and contact both carry all four IP elements', () => {
    const termsBody = docBody('terms', 'en', LEGAL);
    const contactBody = docBody('contact', 'en', LEGAL);

    for (const token of IP_ELEMENTS_EN) {
      expect(termsBody, `terms.en missing IP element "${token}"`).toContain(token);
      expect(contactBody, `contact.en missing IP element "${token}"`).toContain(token);
    }
  });

  it('zh: terms and contact both carry all four IP elements', () => {
    const termsBody = docBody('terms', 'zh', LEGAL);
    const contactBody = docBody('contact', 'zh', LEGAL);

    for (const token of IP_ELEMENTS_ZH) {
      expect(termsBody, `terms.zh missing IP element "${token}"`).toContain(token);
      expect(contactBody, `contact.zh missing IP element "${token}"`).toContain(token);
    }
  });
});
