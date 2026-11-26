/**
 * Ready-made posts companies write for affiliates. `{link}` marks where each
 * affiliate's own referral link goes.
 */

export const POST_TITLE_MAX = 100;
export const POST_BODY_MAX = 2000;
export const LINK_PLACEHOLDER = "{link}";

/**
 * The post as an affiliate shares it: every `{link}` replaced with their link,
 * or the link added at the end if the company left the placeholder out.
 */
export function fillPost(body: string, link: string): string {
  const text = body.trim();
  return text.includes(LINK_PLACEHOLDER)
    ? // A function, so "$&" and friends in the link are copied as written.
      text.replaceAll(LINK_PLACEHOLDER, () => link)
    : `${text}\n\n${link}`;
}
