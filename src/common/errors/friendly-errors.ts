/**
 * Friendly-error catalog: maps known API failures to a plain-language Indonesian message plus a
 * concrete next step, so dashboard users are not left staring at raw engine/SMTP text.
 *
 * This module is the SINGLE place the mapping lives. The global {@link FriendlyExceptionFilter}
 * consults it for every error response and attaches `friendlyMessage`, `hint`, and a stable
 * `errorCode` next to the untouched `{ message, error, statusCode }` body — status codes and
 * existing fields never change, so API clients keep working exactly as before. Unknown errors
 * resolve to `null` and pass through verbatim (safe fallback).
 *
 * Matching is ordered: the first entry whose status constraint (when present) and message pattern
 * both match wins, so specific causes (SMTP auth, SSRF, recipient unreachable) are listed before
 * the broader buckets (validation, session-not-ready).
 */
export interface FriendlyError {
  /** Stable machine-readable code clients may switch on (never localized, never renamed). */
  code: string;
  /** Plain-language Indonesian summary of what went wrong. */
  friendlyMessage: string;
  /** Concrete step the user can take to fix it. */
  hint: string;
}

interface FriendlyErrorRule extends FriendlyError {
  /** When set, the rule only applies to these HTTP status codes. */
  statuses?: readonly number[];
  /** Case-insensitive pattern tested against the joined technical message text. */
  pattern: RegExp;
}

const RULES: readonly FriendlyErrorRule[] = [
  {
    code: 'MEDIA_TOO_LARGE',
    statuses: [413],
    pattern:
      /exceeds the maximum allowed size|payload too large|media.*too large|file.*too large|request entity too large/i,
    friendlyMessage: 'File media terlalu besar untuk dikirim.',
    hint: 'Kompres atau perkecil file (maksimal sekitar 50 MB), lalu coba kirim lagi. Untuk video yang sangat panjang, kirim sebagai tautan saja.',
  },
  {
    code: 'RATE_LIMITED',
    statuses: [429],
    pattern: /too many requests|rate limit|throttler|pacing|daily cap|slow down/i,
    friendlyMessage: 'Terlalu banyak permintaan dalam waktu singkat, jadi permintaan ini ditahan sementara.',
    hint: 'Tunggu sekitar 1 menit lalu coba lagi. Jika mengirim pesan massal, kurangi kecepatannya dan beri jeda antar pesan agar nomor tidak dibatasi WhatsApp.',
  },
  {
    code: 'SSRF_BLOCKED',
    pattern: /destination address is not allowed|ssrf|blocked internal address|resolves to a blocked/i,
    friendlyMessage: 'Alamat tujuan ditolak demi keamanan.',
    hint: 'Gunakan URL publik (https) yang bisa diakses dari internet. Alamat lokal/internal seperti localhost atau IP privat tidak diizinkan.',
  },
  {
    code: 'SMTP_AUTH_FAILED',
    pattern: /invalid login|authentication failed|eauth|535|username and password not accepted|smtp.*auth|auth.*smtp/i,
    friendlyMessage: 'Login ke server email (SMTP) gagal.',
    hint: 'Periksa username dan password SMTP di Pengaturan Email. Untuk Gmail/Google Workspace, gunakan App Password — bukan password akun biasa.',
  },
  {
    code: 'SMTP_NOT_CONFIGURED',
    pattern:
      /email notifications are not enabled|smtp host is not configured|email settings could not be loaded|host is required when email is enabled/i,
    friendlyMessage: 'Email alert belum diaktifkan atau belum terkonfigurasi.',
    hint: 'Di Pengaturan Email: aktifkan email, isi host SMTP (mis. smtp.gmail.com), username, password, dan alamat pengirim, lalu simpan dan kirim email tes lagi.',
  },
  {
    code: 'SMTP_UNREACHABLE',
    pattern: /greeting|esocket|smtp|econnrefused.*:(25|465|587|2525)\b/i,
    friendlyMessage: 'Server email (SMTP) tidak merespons.',
    hint: 'Periksa host dan port SMTP (umumnya 587 untuk STARTTLS atau 465 untuk SSL), pastikan server email bisa diakses dari jaringan ini, lalu kirim email tes lagi.',
  },
  {
    code: 'RECIPIENT_NOT_ON_WHATSAPP',
    pattern:
      /could not resolve the recipient|not on whatsapp|no lid for user|not registered on whatsapp|number is not.*whatsapp/i,
    friendlyMessage: 'Nomor tujuan tidak terdaftar di WhatsApp, atau belum pernah chat dengan nomor ini.',
    hint: 'Periksa kembali nomornya dan gunakan format internasional (mis. 628123456789). Jika nomor sudah benar, kirim satu pesan dari HP ke nomor itu terlebih dahulu, lalu coba lagi.',
  },
  {
    code: 'QR_EXPIRED',
    pattern: /qr.*(expired|timeout|timed out|not ready|not available)|pairing.*(timeout|timed out|expired)/i,
    friendlyMessage: 'Kode QR kedaluwarsa atau belum siap dipindai.',
    hint: 'Klik Start pada sesi untuk membuat QR baru, lalu segera pindai dari WhatsApp di HP: Setelan → Perangkat tertaut → Tautkan perangkat.',
  },
  {
    code: 'AUTH_TIMEOUT',
    pattern:
      /auth.*(timeout|timed out)|authentication timed out|timed out waiting for whatsapp|init.*timeout|engine.*timeout/i,
    friendlyMessage: 'Proses login WhatsApp kehabisan waktu sebelum selesai.',
    hint: 'Coba Start sesi lagi. Jika berulang, periksa koneksi internet server dan pastikan sesi WhatsApp Web lain tidak mengganggu proses login.',
  },
  {
    code: 'SESSION_FORBIDDEN',
    statuses: [401, 403],
    pattern: /not allowed.*session|session.*not allowed|access to (this )?session|outside.*scope|allowedSessions/i,
    friendlyMessage: 'Sesi WhatsApp ini bukan milik akun Anda.',
    hint: 'Gunakan sesi milik Anda sendiri, atau minta admin memberi akses ke sesi tersebut.',
  },
  {
    code: 'PERMISSION_DENIED',
    statuses: [403],
    pattern: /insufficient permissions|required: (admin|operator)/i,
    friendlyMessage: 'Akun Anda tidak punya izin untuk tindakan ini.',
    hint: 'Minta admin menaikkan peran akun Anda (Operator atau Admin) bila memang dibutuhkan.',
  },
  {
    code: 'SESSION_NOT_READY',
    statuses: [400, 409],
    pattern:
      /session is not connected|client is not ready|session.*not started|not started|engine.*not ready|session.*not ready/i,
    friendlyMessage: 'Sesi WhatsApp belum terhubung (belum ready).',
    hint: 'Buka halaman Sessions, klik Start pada sesi, lalu pindai QR sampai statusnya Ready sebelum mengirim pesan.',
  },
  {
    code: 'INVALID_CHAT_ID',
    statuses: [400],
    pattern: /chatid|chat id|invalid.*(phone|number|recipient)|phone.*invalid|must be.*valid.*(phone|number)/i,
    friendlyMessage: 'Format nomor atau chat tujuan tidak valid.',
    hint: 'Gunakan nomor format internasional tanpa spasi dan simbol (mis. 628123456789), atau chatId grup yang benar (diakhiri @g.us).',
  },
  {
    code: 'SESSION_NOT_FOUND',
    statuses: [404],
    pattern: /session.*not found/i,
    friendlyMessage: 'Sesi WhatsApp tidak ditemukan.',
    hint: 'Sesi mungkin sudah dihapus. Muat ulang daftar sesi dan pilih sesi yang masih ada.',
  },
  {
    code: 'SESSION_ALREADY_CONNECTED',
    statuses: [400, 409],
    pattern: /already authenticated|already connected|already logged in/i,
    friendlyMessage: 'Sesi WhatsApp ini sudah terhubung.',
    hint: 'Tidak perlu memindai QR lagi — sesi sudah login dan bisa langsung digunakan untuk mengirim pesan.',
  },
  {
    code: 'VALIDATION_FAILED',
    statuses: [400],
    // Any remaining 400 with a non-empty message is a caller-input problem; the technical detail
    // stays available in `message` for the dashboard's expandable technical view.
    pattern: /.+/,
    friendlyMessage: 'Data yang dikirim belum lengkap atau tidak valid.',
    hint: 'Periksa kembali isian formulir, lalu coba lagi. Detail teknisnya bisa dilihat pada bagian "Detail teknis".',
  },
];

/** The stable codes the catalog can emit — exported so clients/tests can pin the contract. */
export const FRIENDLY_ERROR_CODES: readonly string[] = RULES.map(rule => rule.code);

/**
 * Resolve the friendly rendering for an error, or `null` when the error is not a known case
 * (callers then leave the response untouched). `message` may be the validation string array.
 */
export function resolveFriendlyError(statusCode: number, message: string | string[] | undefined): FriendlyError | null {
  const text = (Array.isArray(message) ? message.join(' ') : (message ?? '')).trim();
  if (!text) return null;
  for (const rule of RULES) {
    if (rule.statuses && !rule.statuses.includes(statusCode)) continue;
    if (!rule.pattern.test(text)) continue;
    return { code: rule.code, friendlyMessage: rule.friendlyMessage, hint: rule.hint };
  }
  return null;
}
