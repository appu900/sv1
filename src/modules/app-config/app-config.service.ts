import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  AppConfig,
  AppConfigDocument,
} from '../../database/schemas/app-config.schema';
import {
  normaliseRules,
  RedesignFlags,
  RedesignRules,
  resolveRedesignFlags,
} from './redesign-flags';

const REDESIGN_KEY = 'redesign';
const CACHE_TTL_MS = 30_000;

@Injectable()
export class AppConfigService {
  private readonly logger = new Logger(AppConfigService.name);
  private cache: { rules: RedesignRules; version: number; at: number } | null = null;

  constructor(
    @InjectModel(AppConfig.name)
    private readonly appConfigModel: Model<AppConfigDocument>,
    @Optional() private readonly config?: ConfigService,
  ) {}

  /**
   * Saveful Savers: while `SAVERS_ENABLED` is not `true` the `savers` area is left out of every response, so the
   * app-config answers stay exactly what they were before Savers (the app treats a missing area as off).
   */
  private hideSavers<T extends object>(o: T): T {
    if (String(this.config?.get('SAVERS_ENABLED') ?? '').trim().toLowerCase() === 'true') return o;
    const { savers: _hidden, ...rest } = o as T & { savers?: unknown };
    return rest as T;
  }

  /** Stored rollout rules, cached for 30 s per server instance. */
  async getRules(): Promise<{ rules: RedesignRules; version: number }> {
    const now = Date.now();
    if (this.cache && now - this.cache.at < CACHE_TTL_MS) {
      return { rules: this.cache.rules, version: this.cache.version };
    }
    try {
      const doc = await this.appConfigModel
        .findOne({ key: REDESIGN_KEY })
        .lean();
      const rules = normaliseRules(doc?.rules as any);
      const version = doc?.version ?? 0;
      this.cache = { rules, version, at: now };
      return { rules, version };
    } catch (error) {
      // Never fail the app over switches: fall back to the last value, else all off.
      this.logger.error(`Could not load app config: ${(error as Error).message}`);
      return this.cache
        ? { rules: this.cache.rules, version: this.cache.version }
        : { rules: normaliseRules(null), version: 0 };
    }
  }

  /** The switches as plain booleans for one viewer. */
  async getFlags(viewer: {
    userId: string | null;
    appVersion: string | null;
  }): Promise<{ version: number; redesign: RedesignFlags }> {
    const { rules, version } = await this.getRules();
    return { version, redesign: this.hideSavers(resolveRedesignFlags(rules, viewer)) };
  }

  /** `GET /app-config/rules` (admin): the stored rules, without the `savers` area while Savers is off. */
  async getRulesView(): Promise<{ rules: RedesignRules; version: number }> {
    const { rules, version } = await this.getRules();
    return { rules: this.hideSavers(rules), version };
  }

  /** Replaces the rules (admin). Invalid values are cleaned, not rejected. */
  async updateRules(
    input: unknown,
    updatedBy?: string,
  ): Promise<{ rules: RedesignRules; version: number }> {
    // A PUT without a `savers` entry (an admin tool that does not know the area yet) keeps the stored Savers rollout
    // instead of switching it off.
    const body = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    if (!('savers' in body)) {
      const stored = await this.appConfigModel.findOne({ key: REDESIGN_KEY }).lean();
      const storedSavers = (stored?.rules as Record<string, unknown> | undefined)?.savers;
      if (storedSavers !== undefined) body.savers = storedSavers;
    }
    const rules = normaliseRules(body as any);
    const doc = await this.appConfigModel
      .findOneAndUpdate(
        { key: REDESIGN_KEY },
        { $set: { rules, updatedBy }, $inc: { version: 1 } },
        { new: true, upsert: true },
      )
      .lean();
    this.cache = null;
    return { rules: this.hideSavers(normaliseRules(doc?.rules as any)), version: doc?.version ?? 1 };
  }
}
