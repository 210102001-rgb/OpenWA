import * as fs from 'fs';
import * as path from 'path';
import { formatPhoneForDisplay } from '../phonebook/phone.util';

/**
 * Branded HTML email rendering for Goffi Beacon (the dashboard brand).
 *
 * Brand tokens are taken from the dashboard itself, not invented here:
 * - beacon blue `#0085b5` / hover `#006e97` — `[data-theme='beacon']` `--primary`
 *   in dashboard/src/App.css
 * - tri-color bar `#0085b5 → #a9cd38 → #d2ae34 → #e32127` — the "Beacon
 *   signature" bar in dashboard/src/components/Layout.css (from the logo)
 * - surfaces/text `#d7e5f0` page, `#ffffff` card, `#0f172a` / `#3d5a6c` /
 *   `#94a3b8` text, `#c2d4e2` border — beacon theme tokens in App.css
 * - font stack starts with 'Plus Jakarta Sans' (dashboard font) and falls back
 *   to system fonts, since webfonts are unreliable in mail clients.
 *
 * The markup is table-based with inline styles for Gmail/Outlook-class
 * clients. Every dynamic value is HTML-escaped. The plain-text part carries
 * the same information as the HTML part (balanced multipart — never an
 * image-only message, which spam filters penalize).
 */

export const BRAND_NAME = 'Goffi Beacon';
export const BRAND_TAGLINE = 'WhatsApp API Gateway';
export const LOGO_CID = 'goffi-beacon-logo';
/** Email-sized logo variant (96px, palette-quantized) shipped next to the full dashboard logo. */
export const EMAIL_LOGO_FILENAME = 'goffi-beacon-logo-email.png';
/** Public path of the full logo on a hosted dashboard (Vite serves dashboard/public at the root). */
export const HOSTED_LOGO_PATH = '/goffi-beacon-logo.png';

const COLORS = {
  page: '#d7e5f0',
  card: '#ffffff',
  border: '#c2d4e2',
  detailBg: '#f4f8fc',
  textPrimary: '#0f172a',
  textSecondary: '#3d5a6c',
  textMuted: '#94a3b8',
  primary: '#0085b5',
  primaryHover: '#006e97',
  danger: '#e32127',
  warningBg: '#fdf6e0',
  warningText: '#7a5c00',
  successBg: '#e8f6ec',
  successText: '#146c2e',
} as const;

const FONT_STACK = "'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, Arial, Helvetica, sans-serif";

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface DisconnectAlertEmailInput {
  sessionName: string;
  phone?: string | null;
  status: 'disconnected' | 'failed';
  localTime: string;
  timeZone: string;
  utcTime: string;
  reason?: string | null;
  cooldownMinutes: number;
  dashboardUrl?: string | null;
  /** Full img src for the header logo: `cid:…` (inline attachment) or an https URL (hosted). */
  logoSrc?: string | null;
}

export interface TestEmailInput {
  sentAtIso: string;
  dashboardUrl?: string | null;
  /** Full img src for the header logo: `cid:…` (inline attachment) or an https URL (hosted). */
  logoSrc?: string | null;
}

/** Escape a dynamic value for HTML text/attribute contexts. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Public dashboard URL for the CTA button, from the same env contract the
 * rest of the app uses (DASHBOARD_URL, else BASE_URL). Returns null when no
 * public URL is configured — the email then shows text guidance instead of
 * a dead localhost link.
 */
export function resolveDashboardUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const raw = (env.DASHBOARD_URL || env.BASE_URL || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return raw.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export interface ResolvedLogo {
  cid: string;
  filename: string;
  content: Buffer;
  contentType: string;
}

let logoCache: ResolvedLogo | null | undefined;

/**
 * Locate the email-sized Goffi Beacon logo shipped with the dashboard
 * (built output first, then the source public dir for dev) so it can ride
 * along as an inline CID attachment — no public hosting needed for the
 * logo to render. The 96px email variant is preferred (the header shows
 * it at 44px; 96px covers retina); the full-size dashboard logo is the
 * fallback when the variant is absent. Returns null when no asset is
 * found; templates then fall back to the text wordmark alone.
 */
export function resolveLogo(): ResolvedLogo | null {
  if (logoCache !== undefined) return logoCache;
  const candidates = [
    path.resolve(__dirname, `../../../dashboard/dist/${EMAIL_LOGO_FILENAME}`),
    path.resolve(__dirname, `../../../dashboard/public/${EMAIL_LOGO_FILENAME}`),
    path.join(process.cwd(), `dashboard/dist/${EMAIL_LOGO_FILENAME}`),
    path.join(process.cwd(), `dashboard/public/${EMAIL_LOGO_FILENAME}`),
    path.resolve(__dirname, '../../../dashboard/dist/goffi-beacon-logo.png'),
    path.resolve(__dirname, '../../../dashboard/public/goffi-beacon-logo.png'),
    path.join(process.cwd(), 'dashboard/dist/goffi-beacon-logo.png'),
    path.join(process.cwd(), 'dashboard/public/goffi-beacon-logo.png'),
  ];
  for (const candidate of candidates) {
    try {
      const content = fs.readFileSync(candidate);
      logoCache = { cid: LOGO_CID, filename: 'goffi-beacon-logo.png', content, contentType: 'image/png' };
      return logoCache;
    } catch {
      // Try the next candidate.
    }
  }
  logoCache = null;
  return logoCache;
}

/** Test hook: forget the cached logo lookup. */
export function resetLogoCache(): void {
  logoCache = undefined;
}

/**
 * Header logo source for rendered emails. With a public HTTPS dashboard
 * URL the hosted logo is referenced directly and nothing is attached —
 * the lightest, most reliable rendering path. Otherwise the logo rides
 * as an inline CID attachment (MailService attaches it with
 * Content-Disposition: inline when the HTML references the cid). Returns
 * null when neither is available; the text wordmark then stands alone.
 */
export function resolveLogoSrc(env: NodeJS.ProcessEnv = process.env): string | null {
  const dashboardUrl = resolveDashboardUrl(env);
  if (dashboardUrl && dashboardUrl.startsWith('https://')) {
    return `${dashboardUrl}${HOSTED_LOGO_PATH}`;
  }
  const logo = resolveLogo();
  return logo ? `cid:${logo.cid}` : null;
}

function triColorBar(): string {
  // Segmented cells (not a CSS gradient) so Outlook renders the bar too.
  const segments: Array<[string, string]> = [
    ['#0085b5', '38%'],
    ['#a9cd38', '30%'],
    ['#d2ae34', '17%'],
    ['#e32127', '15%'],
  ];
  const cells = segments
    .map(
      ([color, width]) =>
        `<td width="${width}" height="4" bgcolor="${color}" style="height:4px;line-height:4px;font-size:0;">&nbsp;</td>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${cells}</tr></table>`;
}

function header(logoSrc: string | null | undefined): string {
  const logoCell = logoSrc
    ? `<td width="52" valign="middle" style="padding-right:12px;"><img src="${escapeHtml(logoSrc)}" width="44" height="44" alt="${BRAND_NAME} logo" style="display:block;width:44px;height:44px;border:0;" /></td>`
    : '';
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
    <tr>
      ${logoCell}
      <td valign="middle">
        <div style="font-family:${FONT_STACK};font-size:20px;line-height:24px;font-weight:700;color:${COLORS.textPrimary};">${BRAND_NAME}</div>
        <div style="font-family:${FONT_STACK};font-size:12px;line-height:16px;color:${COLORS.textSecondary};">${BRAND_TAGLINE}</div>
      </td>
    </tr>
  </table>`;
}

function statusPill(label: string, bg: string, color: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="${bg}" style="border-radius:999px;padding:4px 12px;font-family:${FONT_STACK};font-size:12px;line-height:16px;font-weight:600;color:${color};">${escapeHtml(label)}</td></tr></table>`;
}

function detailRows(rows: Array<[string, string]>): string {
  const body = rows
    .map(
      ([label, value], index) => `
      <tr>
        <td width="38%" valign="top" style="padding:8px 12px;font-family:${FONT_STACK};font-size:13px;line-height:18px;color:${COLORS.textSecondary};${index > 0 ? `border-top:1px solid ${COLORS.border};` : ''}">${escapeHtml(label)}</td>
        <td valign="top" class="detail-value" style="padding:8px 12px;font-family:${FONT_STACK};font-size:13px;line-height:18px;font-weight:600;color:${COLORS.textPrimary};word-break:break-word;${index > 0 ? `border-top:1px solid ${COLORS.border};` : ''}">${escapeHtml(value)}</td>
      </tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.detailBg}" style="border:1px solid ${COLORS.border};border-radius:8px;">${body}</table>`;
}

function ctaButton(url: string, label: string): string {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0">
    <tr>
      <td bgcolor="${COLORS.primary}" style="border-radius:8px;">
        <a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:12px 24px;font-family:${FONT_STACK};font-size:14px;line-height:20px;font-weight:700;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a>
      </td>
    </tr>
  </table>`;
}

function layout(options: {
  preheader: string;
  logoSrc?: string | null;
  title: string;
  pill: string;
  bodyHtml: string;
  footerNotes: string[];
}): string {
  const footer = options.footerNotes
    .map(
      note =>
        `<div style="font-family:${FONT_STACK};font-size:12px;line-height:17px;color:${COLORS.textMuted};margin-top:4px;">${escapeHtml(note)}</div>`,
    )
    .join('');
  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(options.title)}</title>
<style>
@media only screen and (max-width: 620px) {
  .card-pad { padding-left: 16px !important; padding-right: 16px !important; }
  .detail-value { word-break: break-word !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:${COLORS.page};">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapeHtml(options.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${COLORS.page}">
  <tr>
    <td align="center" style="padding:24px 12px;">
      <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
        <tr>
          <td bgcolor="${COLORS.card}" style="border:1px solid ${COLORS.border};border-radius:12px;overflow:hidden;">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr><td class="card-pad" style="padding:20px 28px 16px 28px;">${header(options.logoSrc)}</td></tr>
              <tr><td>${triColorBar()}</td></tr>
              <tr>
                <td class="card-pad" style="padding:24px 28px 8px 28px;">
                  <div style="font-family:${FONT_STACK};font-size:20px;line-height:26px;font-weight:700;color:${COLORS.textPrimary};">${escapeHtml(options.title)}</div>
                  <div style="margin-top:10px;">${options.pill}</div>
                </td>
              </tr>
              <tr><td class="card-pad" style="padding:8px 28px 24px 28px;">${options.bodyHtml}</td></tr>
              <tr>
                <td class="card-pad" style="padding:16px 28px 22px 28px;border-top:1px solid ${COLORS.border};">
                  <div style="font-family:${FONT_STACK};font-size:12px;line-height:17px;color:${COLORS.textSecondary};">Email ini dikirim otomatis oleh ${BRAND_NAME}. Mohon tidak dibalas.</div>
                  ${footer}
                </td>
              </tr>
            </table>
          </td>
        </tr>
        <tr>
          <td align="center" style="padding:14px 12px 0 12px;font-family:${FONT_STACK};font-size:11px;line-height:15px;color:${COLORS.textSecondary};">${BRAND_NAME} — ${BRAND_TAGLINE}</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 14px 0;font-family:${FONT_STACK};font-size:14px;line-height:21px;color:${COLORS.textPrimary};">${escapeHtml(text)}</p>`;
}

/** Disconnect alert email: branded HTML + matching plain text. */
export function renderDisconnectAlertEmail(input: DisconnectAlertEmailInput): RenderedEmail {
  const failed = input.status === 'failed';
  const statusLabel = failed ? 'Gagal (failed)' : 'Terputus (disconnected)';
  const subject = failed
    ? `[${BRAND_NAME}] Sesi ${input.sessionName} gagal`
    : `[${BRAND_NAME}] Sesi ${input.sessionName} terputus`;

  // Display-only local formatting (628… → 08…); the stored/sent number stays international.
  const displayPhone = input.phone ? (formatPhoneForDisplay(input.phone) ?? input.phone) : null;

  const rows: Array<[string, string]> = [
    ['Nama sesi', input.sessionName],
    ...(displayPhone ? [['Nomor WhatsApp', displayPhone] as [string, string]] : []),
    ['Status akhir', statusLabel],
    ['Waktu kejadian', `${input.localTime} (${input.timeZone})`],
    ['Waktu (UTC)', input.utcTime],
    ...(input.reason ? [['Alasan', input.reason] as [string, string]] : []),
  ];

  const guidance = input.dashboardUrl
    ? ctaButton(`${input.dashboardUrl}/sessions`, 'Buka Dashboard — Sessions')
    : `<div style="font-family:${FONT_STACK};font-size:13px;line-height:19px;color:${COLORS.textSecondary};">Buka dashboard ${BRAND_NAME} → menu Sessions → pilih sesi ini → Reconnect, lalu pindai ulang QR bila diminta.</div>`;

  const bodyHtml = [
    paragraph(
      `Sesi WhatsApp "${input.sessionName}" ${failed ? 'gagal' : 'terputus'} dan memerlukan perhatian agar dapat menerima dan mengirim pesan lagi.`,
    ),
    detailRows(rows),
    `<div style="height:18px;line-height:18px;">&nbsp;</div>`,
    guidance,
  ].join('\n');

  const footerNotes = [
    ...(input.cooldownMinutes > 0
      ? [
          `Alert berikutnya untuk sesi ini ditahan selama ${input.cooldownMinutes} menit agar tidak memenuhi kotak masuk Anda.`,
        ]
      : []),
    'Atur penerima dan SMTP di dashboard → Settings → Email.',
  ];

  const html = layout({
    preheader: `Sesi ${input.sessionName} ${failed ? 'gagal' : 'terputus'} — buka dashboard untuk menyambungkan lagi.`,
    logoSrc: input.logoSrc,
    title: failed ? 'Sesi WhatsApp Gagal' : 'Sesi WhatsApp Terputus',
    pill: statusPill(statusLabel, failed ? '#fdecec' : COLORS.warningBg, failed ? COLORS.danger : COLORS.warningText),
    bodyHtml,
    footerNotes,
  });

  const text = [
    `${BRAND_NAME} — ${BRAND_TAGLINE}`,
    '',
    `Sesi WhatsApp "${input.sessionName}" ${failed ? 'gagal (failed)' : 'terputus (disconnected)'}.`,
    '',
    `Nama sesi: ${input.sessionName}`,
    ...(displayPhone ? [`Nomor WhatsApp: ${displayPhone}`] : []),
    `Status akhir: ${input.status}`,
    `Waktu kejadian: ${input.localTime} (${input.timeZone}) / ${input.utcTime}`,
    ...(input.reason ? [`Alasan: ${input.reason}`] : []),
    '',
    'Sesi ini memerlukan perhatian agar dapat menerima dan mengirim pesan lagi.',
    ...(input.dashboardUrl
      ? [`Buka dashboard: ${input.dashboardUrl}/sessions`]
      : ['Buka dashboard → menu Sessions → pilih sesi ini → Reconnect, lalu pindai ulang QR bila diminta.']),
    '',
    `Email ini dikirim otomatis oleh ${BRAND_NAME}. Mohon tidak dibalas.`,
    ...(input.cooldownMinutes > 0
      ? [`Alert berikutnya untuk sesi ini ditahan selama ${input.cooldownMinutes} menit.`]
      : []),
    'Atur penerima dan SMTP di dashboard → Settings → Email.',
  ].join('\n');

  return { subject, text, html };
}

/** SMTP test email: same branded shell, success content. */
export function renderTestEmail(input: TestEmailInput): RenderedEmail {
  const subject = `[${BRAND_NAME}] Email tes`;
  const rows: Array<[string, string]> = [
    ['Status', 'Pengaturan email berfungsi'],
    ['Waktu pengiriman', input.sentAtIso],
  ];
  const bodyHtml = [
    paragraph(
      'Ini adalah email tes dari dashboard. Jika Anda menerima email ini, pengaturan SMTP sudah benar dan alert sesi terputus dapat dikirim ke alamat penerima.',
    ),
    detailRows(rows),
    ...(input.dashboardUrl
      ? [`<div style="height:18px;line-height:18px;">&nbsp;</div>`, ctaButton(input.dashboardUrl, 'Buka Dashboard')]
      : []),
  ].join('\n');

  const html = layout({
    preheader: 'Pengaturan email berfungsi — alert sesi terputus siap dikirim.',
    logoSrc: input.logoSrc,
    title: 'Pengaturan Email Berfungsi',
    pill: statusPill('Tes berhasil', COLORS.successBg, COLORS.successText),
    bodyHtml,
    footerNotes: ['Atur penerima dan SMTP di dashboard → Settings → Email.'],
  });

  const text = [
    `${BRAND_NAME} — ${BRAND_TAGLINE}`,
    '',
    'Ini adalah email tes.',
    '',
    'Jika Anda menerima email ini, pengaturan SMTP sudah benar dan alert sesi terputus dapat dikirim.',
    '',
    `Waktu pengiriman: ${input.sentAtIso}`,
    ...(input.dashboardUrl ? ['', `Buka dashboard: ${input.dashboardUrl}`] : []),
    '',
    `Email ini dikirim otomatis oleh ${BRAND_NAME}. Mohon tidak dibalas.`,
  ].join('\n');

  return { subject, text, html };
}
