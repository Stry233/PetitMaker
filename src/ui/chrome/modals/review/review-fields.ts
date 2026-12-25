import type { TextField } from '../../../../pipelines/moderation';
import type { I18nKey, Translate } from '../../../../i18n/keys';

/** What a refusal of `fields` says, a sentence a line: the fields the reader can edit are named in one
 *  sentence that asks for the edit, and the design notes, which no field of the window edits, in a
 *  sentence of their own that says what the reader can do instead. */
export function refusalLines(t: Translate, fields: readonly TextField[]): string[] {
  const edited = fields.filter((field) => field !== 'design-notes');
  return [
    ...(edited.length > 0 ? [t('export.review.content', { fields: edited.map((field) => t(REVIEW_FIELD_LABEL[field])).join(', ') })] : []),
    ...(fields.includes('design-notes') ? [t('export.design_notes_refused')] : []),
  ];
}

/** The label refusal feedback names each reviewed field by. */
export const REVIEW_FIELD_LABEL: Record<TextField, I18nKey> = {
  title: 'export.field_title',
  description: 'export.field_desc',
  footer: 'export.opt_footer',
  // No export sentence names the planet: its name field shows its own refusal, `planet.review_refused`.
  stencil: 'generate.kind_text',
  planet: 'planet.name_field',
  // A custom note tag's field shows its own refusal, `annot.tag_refused`.
  tag: 'annot.tag',
  // A blueprint's imported texts are checked in the background; a share of blueprints names them in its refusal.
  'blueprint-name': 'blueprint.field_name',
  'blueprint-author': 'blueprint.field_author',
  'blueprint-folder': 'blueprint.field_folder',
  'design-notes': 'export.design_notes',
};
