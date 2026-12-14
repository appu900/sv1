import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';
import {
  otpTemplate,
  welcomeTemplate,
  passwordResetTemplate,
  accountDeletionTemplate,
  chefReferralStatementTemplate,
  saversReceiptTemplate,
  saversRecallTemplate,
} from './email-templates';
import { EmailJobData, EmailJobType, emailForLog } from './email.constants';

@Injectable()
export class EmailService implements OnModuleInit {
  private readonly logger = new Logger(EmailService.name);
  private readonly transporter: nodemailer.Transporter;
  private readonly fromEmail: string;

  private static readonly MAX_RETRIES = 3;
  private static readonly BASE_DELAY_MS = 2_000;

  constructor(private readonly configService: ConfigService) {
    this.fromEmail =
      this.configService.get<string>('FROM_EMAIL') ??
      '"Saveful" <info@saveful.com>';

    this.transporter = nodemailer.createTransport({
      pool: true,
      maxConnections: 5,
      maxMessages: 100,
      host: this.configService.get<string>('SMTP_HOST'),
      port: this.configService.get<number>('SMTP_PORT') ?? 587,
      secure: false, 
      requireTLS: true,
      auth: {
        user: this.configService.get<string>('SMTP_USER'),
        pass: this.configService.get<string>('SMTP_PASS'),
      },
    });
  }

  async onModuleInit() {
    // Nodemailer accepts an undefined host/user without complaint and only
    // fails per-send, which reads as "email silently stopped working". Name the
    // missing variables up front instead.
    const missing = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'].filter(
      (key) => !this.configService.get<string>(key),
    );
    if (missing.length) {
      this.logger.error(
        `Email is NOT configured — missing ${missing.join(', ')}. ` +
          'Every send will fail until these are set in this environment.',
      );
      return;
    }

    try {
      await this.transporter.verify();
      this.logger.log(
        `SMTP server is ready to send emails (from: ${this.fromEmail})`,
      );
    } catch (error) {
      this.logger.error('SMTP verification failed', error);
    }
  }


  /**
   * Single dispatch point for a queued email payload.
   *
   * Both the BullMQ worker and the inline fallback in EmailQueueService route
   * through here, so the two delivery paths can never drift apart.
   */
  async send(data: EmailJobData): Promise<void> {
    switch (data.type) {
      case EmailJobType.OTP:
        return this.sendOTPEmail(data.email, data.otpCode, data.expiryMinutes);

      case EmailJobType.WELCOME:
        return this.sendWelcomeEmail(data.email, data.userName);

      case EmailJobType.PASSWORD_RESET:
        return this.sendPasswordResetOTPEmail(
          data.email,
          data.otpCode,
          data.expiryMinutes,
        );

      case EmailJobType.ACCOUNT_DELETION:
        return this.sendAccountDeletionEmail(data.email, data.userName);

      case EmailJobType.CHEF_REFERRAL_STATEMENT:
        return this.sendWithRetry(
          data.email,
          `Your Saveful referral payout for ${data.quarter}`,
          chefReferralStatementTemplate(data),
        );

      case EmailJobType.SAVERS_RECEIPT:
        return this.sendWithRetry(
          data.email,
          `Your Saveful Savers receipt ${data.reference}`,
          saversReceiptTemplate(data),
          emailForLog(data),
        );

      case EmailJobType.SAVERS_RECALL:
        return this.sendWithRetry(
          data.email,
          `Important: food recall for ${data.productName}`,
          saversRecallTemplate(data),
          emailForLog(data),
        );

      default:
        this.logger.error(
          `Unknown email job type: ${(data as EmailJobData).type}`,
        );
    }
  }

  async sendOTPEmail(
    email: string,
    otpCode: string,
    expiryMinutes: number = 10,
  ): Promise<void> {
    const html = otpTemplate(otpCode, expiryMinutes);
    await this.sendWithRetry(email, 'Your Saveful Verification Code', html);
    this.logger.log(`OTP email sent to ${email}`);
  }

  async sendWelcomeEmail(email: string, userName: string): Promise<void> {
    const html = welcomeTemplate(userName);
    await this.sendWithRetry(email, 'Welcome to Saveful', html);
    this.logger.log(`Welcome email sent to ${email}`);
  }

  async sendPasswordResetOTPEmail(
    email: string,
    otpCode: string,
    expiryMinutes: number = 15,
  ): Promise<void> {
    const html = passwordResetTemplate(otpCode, expiryMinutes);
    await this.sendWithRetry(email, 'Reset your Saveful password', html);
    this.logger.log(`Password reset email sent to ${email}`);
  }

  async sendAccountDeletionEmail(
    email: string,
    userName: string,
  ): Promise<void> {
    const html = accountDeletionTemplate(userName);
    await this.sendWithRetry(
      email,
      'Your Saveful account has been deleted',
      html,
    );
    this.logger.log(`Account deletion email sent to ${email}`);
  }

  private async sendWithRetry(
    to: string,
    subject: string,
    html: string,
    logTo: string = to,
  ): Promise<void> {
    let lastError: Error | undefined;

    for (
      let attempt = 1;
      attempt <= EmailService.MAX_RETRIES;
      attempt++
    ) {
      try {
        const info = await this.transporter.sendMail({
          from: this.fromEmail,
          to,
          subject,
          html,
        });
        this.logger.debug(`Message ID: ${info.messageId}`);
        return;
      } catch (error: any) {
        lastError = error;
        this.logger.warn(
          `Send attempt ${attempt}/${EmailService.MAX_RETRIES} failed for ${logTo}: ${error.message}`,
        );
        if (attempt < EmailService.MAX_RETRIES) {
          const delay =
            EmailService.BASE_DELAY_MS * Math.pow(2, attempt - 1);
          await new Promise((r) => setTimeout(r, delay));
        }
      }
    }

    this.logger.error(
      `All ${EmailService.MAX_RETRIES} attempts exhausted for ${logTo}`,
      lastError?.stack,
    );
    throw lastError;
  }
}
