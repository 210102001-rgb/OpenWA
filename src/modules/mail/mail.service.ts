import { Injectable } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { createLogger } from '../../common/services/logger.service';
import { EffectiveEmailSettings, EmailSettingsService } from './email-settings.service';

export type MailFailureKind = 'disabled' | 'not_configured' | 'send_failed';

export interface MailSendResult {
  ok: boolean;
  /** Human-readable outcome. Never contains the SMTP password. */
  message: string;
  /** Present only when ok=false; lets the test endpoint map disabled/config to 400 and SMTP failures to 502. */
  failureKind?: MailFailureKind;
}

/**
 * SMTP sender over the effective email settings. `send` NEVER throws: every failure —
 * disabled, unconfigured, DNS, auth, timeout — comes back as a result value, so alert
 * paths can fire-and-forget without a mail outage ever disturbing session handling.
 * A fresh transport is built per send (volume is alert-scale, and settings edits then
 * apply immediately with no cache to invalidate).
 */
@Injectable()
export class MailService {
  private readonly logger = createLogger('MailService');

  constructor(private readonly emailSettingsService: EmailSettingsService) {}

  async send(to: string | string[], subject: string, text: string): Promise<MailSendResult> {
    const recipients = (Array.isArray(to) ? to : [to]).filter(address => address.trim() !== '');
    if (recipients.length === 0) {
      return { ok: false, message: 'No recipient address given', failureKind: 'not_configured' };
    }

    let settings: EffectiveEmailSettings;
    try {
      settings = await this.emailSettingsService.getEffective();
    } catch (error) {
      this.logger.warn('Could not load email settings for send', {
        error: error instanceof Error ? error.message : String(error),
      });
      return { ok: false, message: 'Email settings could not be loaded', failureKind: 'not_configured' };
    }

    if (!settings.enabled) {
      return { ok: false, message: 'Email notifications are not enabled', failureKind: 'disabled' };
    }
    if (!settings.host) {
      return { ok: false, message: 'SMTP host is not configured', failureKind: 'not_configured' };
    }
    const fromAddress = settings.fromAddress ?? settings.username;
    if (!fromAddress) {
      return {
        ok: false,
        message: 'Sender address is not configured (set fromAddress or username)',
        failureKind: 'not_configured',
      };
    }

    try {
      const transport = nodemailer.createTransport({
        host: settings.host,
        port: settings.port,
        secure: settings.secure,
        auth: settings.username ? { user: settings.username, pass: settings.password ?? '' } : undefined,
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 20_000,
      });
      const from = settings.fromName ? `"${settings.fromName.replace(/"/g, "'")}" <${fromAddress}>` : fromAddress;
      const info = await transport.sendMail({ from, to: recipients, subject, text });
      this.logger.log('Email sent', { recipients: recipients.length, subject, messageId: info.messageId });
      return { ok: true, message: `Email sent to ${recipients.join(', ')}` };
    } catch (error) {
      const message = this.safeErrorMessage(error, settings.password);
      this.logger.warn('Email send failed', { recipients: recipients.length, subject, error: message });
      return { ok: false, message, failureKind: 'send_failed' };
    }
  }

  /**
   * Error text safe to return to an admin and to log: the SMTP password is scrubbed if
   * it somehow appears (nodemailer does not echo credentials, but a server banner could),
   * and the text is capped so a verbose server reply cannot flood a response.
   */
  private safeErrorMessage(error: unknown, password: string | null): string {
    let message = error instanceof Error ? error.message : String(error);
    if (password) {
      message = message.split(password).join('***');
    }
    message = message.replace(/\s+/g, ' ').trim();
    if (message.length > 300) message = `${message.slice(0, 297)}...`;
    return message || 'SMTP send failed';
  }
}
