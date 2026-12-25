import type { ReviewResult, TextPart } from '../policy';
import { packageViews } from '../match/variants';
import { lexicalEvidence } from '../match/lexical';
import { politicalEvidence } from '../match/political';
import { reviewVerdict } from '../match/evidence';
import { containsWebsite } from '../match/website';
import { packageChineseEvidence } from '../match/package-chinese';
import type { Provisional } from '../match/segmenter';

export function reviewParts(parts: readonly TextPart[]): Provisional<ReviewResult> {
  const linkedFields = parts.filter(part => [part.text, ...(part.segments ?? [])].some(containsWebsite)).map(part => part.field);
  if (linkedFields.length) return { verdict: { allowed: false, reason: 'website', fields: [...new Set(linkedFields)] }, provisional: false };
  const groups = parts.flatMap(part => [...new Set([part.text, ...(part.segments ?? [])])].map(text => ({ fields: [part.field], text })));
  // Fields a visitor fills side by side are also read as one text; a passage that stands apart is read by itself alone.
  const joined = parts.filter(part => !part.apart);
  if (joined.length > 1) groups.push({ fields: [...new Set(joined.map(part => part.field))], text: joined.map(part => part.text).join('\n') });
  let provisional = false;
  const verdict = reviewVerdict(groups.map(group => {
    const political = politicalEvidence(group.text);
    provisional ||= political.provisional;
    return {
      fields: group.fields,
      evidence: [...packageViews(group.text).flatMap(text => [...lexicalEvidence(text), ...packageChineseEvidence(text)]), ...political.verdict],
    };
  }));
  return { verdict, provisional };
}
