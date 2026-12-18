/**
 * External links — community, issue tracker and donations — shared by the
 * navbar, footer, home page and dialogs. The ONE place that spells out these
 * addresses (tests/unit/lib/externalLinks.test.ts guards against copies).
 *
 * Plain links only: no scripts, widgets or third-party images (the CSP would
 * block them anyway). Whoever renders one spreads `EXTERNAL_LINK_ATTRS` onto
 * the anchor — external site, new tab, no `window.opener`.
 *
 * No server imports, so client components (Navbar) can pull it in safely.
 */
export const DISCORD_INVITE_URL = 'https://discord.gg/8V4bVtXw';
export const GITHUB_ISSUES_URL = 'https://github.com/phash/gp200editor/issues';

export const BUY_ME_A_COFFEE_URL = 'https://buymeacoffee.com/phash';
export const PAYPAL_ME_URL = 'https://paypal.me/mroedig';

export const EXTERNAL_LINK_ATTRS = {
  target: '_blank',
  rel: 'noopener noreferrer',
} as const;
