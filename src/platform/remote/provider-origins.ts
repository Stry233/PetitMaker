/** The API origins of the hosted providers both the assistant and the illustration studio call; each
 *  appends its own API path.
 *  The CSP's `connect-src` admits every HTTPS origin, so it names none of them. */
export const PROVIDER_ORIGINS = {
  openai: 'https://api.openai.com',
  gemini: 'https://generativelanguage.googleapis.com',
  volcanoArk: 'https://ark.cn-beijing.volces.com',
  modelscope: 'https://api-inference.modelscope.cn',
} as const;
