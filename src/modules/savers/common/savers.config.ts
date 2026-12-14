import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Every Savers environment value in one place (DEPLOYMENT.md "Environment variables"). Read on each call, so tests
 * and a restart-free flag flip behave the same. Secrets are returned to their single user and never logged.
 */
@Injectable()
export class SaversConfig {
  constructor(private readonly config: ConfigService) {}

  /** `SAVERS_ENABLED` (default false): off → every /api/savers/* and /api/internal/savers/* route 404s, jobs no-op. */
  get enabled(): boolean {
    return this.bool('SAVERS_ENABLED', false);
  }

  /** `SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED` (default false): kill switch for the V6 nearby matcher. */
  get discoveryNotificationsEnabled(): boolean {
    return this.enabled && this.bool('SAVERS_DISCOVERY_NOTIFICATIONS_ENABLED', false);
  }

  get svforbBaseUrl(): string {
    return (this.config.get<string>('SVFORB_INTERNAL_BASE_URL') ?? '').replace(/\/+$/, '');
  }

  get svforbKeyId(): string {
    return this.config.get<string>('SVFORB_KEY_ID') ?? '';
  }

  get svforbSecret(): string {
    return this.config.get<string>('SVFORB_HMAC_SECRET') ?? '';
  }

  /** svforb → sv1 event signing (svforb `SV1_HMAC_KEY_ID` / `SV1_HMAC_SECRET`). */
  get eventsKeyId(): string {
    return this.config.get<string>('SVFORB_EVENTS_KEY_ID') ?? '';
  }

  get eventsSecret(): string {
    return this.config.get<string>('SVFORB_EVENTS_HMAC_SECRET') ?? '';
  }

  private bool(key: string, fallback: boolean): boolean {
    const raw = this.config.get<string | boolean>(key);
    if (raw === undefined || raw === null || raw === '') return fallback;
    return raw === true || String(raw).trim().toLowerCase() === 'true';
  }
}
