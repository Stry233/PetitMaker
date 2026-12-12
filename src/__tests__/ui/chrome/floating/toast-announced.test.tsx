// @vitest-environment jsdom
/** A toast is gone in a few seconds, so assistive technology hears it as it appears: a refusal
 *  interrupts as an alert, and any other notice waits its turn as a status. */
import { afterEach, expect } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MotionConfig } from 'framer-motion';
import { spec } from '../../../_support/spec';
import { I18nProvider, translateFor } from '../../../../i18n/context';
import { ruleToast } from '../../../../i18n/terms/rule-copy';
import { ToastContainer } from '../../../../ui/chrome/floating/Toast';
import { showToast } from '../../../../platform/channels/toast-bus';

afterEach(cleanup);

const mount = () => render(<MotionConfig reducedMotion="always"><I18nProvider><ToastContainer /></I18nProvider></MotionConfig>);
const t = (key: Parameters<typeof translateFor>[1]) => translateFor('en', key);

spec('UI-99', 'a refusal is an alert holding its reason', () => {
  mount();
  const refusal = ruleToast(t, 'error.object_overlap');
  act(() => { showToast(refusal, 'error'); });
  expect(screen.getByRole('alert').textContent).toContain(refusal);
});

spec('UI-99', 'a notice that refuses nothing is a status', () => {
  mount();
  const done = t('toast.exported_json');
  act(() => { showToast(done, 'info'); });
  expect(screen.getByRole('status').textContent).toContain(done);
  expect(screen.queryByRole('alert')).toBeNull();
});
