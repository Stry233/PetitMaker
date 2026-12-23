/*
 * Keyboard shortcuts use US key legends as stable identifiers for physical positions. The browser's
 * code identifies those positions regardless of OS layout; events without a code fall back to key.
 */
const NUMPAD_OP: Record<string, string> = {
  Add: 'numadd', Subtract: 'numsubtract', Multiply: 'nummultiply',
  Divide: 'numdivide', Decimal: 'numdecimal', Enter: 'numenter',
};

/** US base and Shift legends for the shared physical punctuation keys. */
const PHYSICAL_KEYS: Record<string, readonly [string, string]> = {
  Backquote: ['`', '~'], Minus: ['-', '_'], Equal: ['=', '+'],
  BracketLeft: ['[', '{'], BracketRight: [']', '}'], Backslash: ['\\', '|'],
  Semicolon: [';', ':'], Quote: ["'", '"'], Comma: [',', '<'],
  Period: ['.', '>'], Slash: ['/', '?'], IntlBackslash: ['intlbackslash', 'intlbackslash'],
};
const DIGIT_SHIFTS = ')!@#$%^&*(';

export function eventKeyToken(e: Pick<KeyboardEvent, 'key' | 'shiftKey'> & { code?: string }): string {
  const code = e.code || '';
  if (code.startsWith('Numpad')) {
    const rest = code.slice(6);
    if (rest.length === 1 && rest >= '0' && rest <= '9') return `num${rest}`;
    if (NUMPAD_OP[rest]) return NUMPAD_OP[rest];
  }
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) {
    const digit = code.slice(5);
    return e.shiftKey ? DIGIT_SHIFTS[Number(digit)]! : digit;
  }
  const physical = PHYSICAL_KEYS[code];
  if (physical) return physical[e.shiftKey ? 1 : 0];
  return e.key === ' ' ? 'space' : e.key.toLowerCase();
}

/** Shifted digit positions also match their digit token, for reverse option cycling. */
export function eventKeyTokens(e: Pick<KeyboardEvent, 'key' | 'shiftKey'> & { code?: string }): readonly string[] {
  const typed = eventKeyToken(e);
  const digit = e.shiftKey ? eventKeyToken({ key: e.key, code: e.code, shiftKey: false }) : typed;
  return digit === typed ? [typed] : [typed, digit];
}

/** Letters and digits have stable Shift variants for reverse option cycling. */
export function shiftKeepsToken(token: string): boolean {
  return /^[a-z0-9]$/.test(token);
}
