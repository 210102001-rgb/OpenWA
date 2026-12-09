/**
 * Email-sized Goffi Beacon logo (96×96 PNG, 2186 bytes), embedded as
 * base64 so it ships with the backend build itself.
 *
 * Derived from dashboard/public/goffi-beacon-logo.png (480×480): resized to
 * 96px (the email header shows it at 44px; 96px covers retina displays) and
 * palette-quantized. Embedding it here keeps CID logo rendering independent
 * of whether a dashboard dist/ directory is present next to the API, and
 * avoids a binary asset in the mail module. The dashboard's own logo file
 * is untouched; hosted-logo mode references it by URL instead.
 */
export const EMAIL_LOGO_PNG_BASE64 =
  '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' +
  'AAAASUVORK5CYII=';

export const EMAIL_LOGO_PNG: Buffer = Buffer.from(EMAIL_LOGO_PNG_BASE64, 'base64');
