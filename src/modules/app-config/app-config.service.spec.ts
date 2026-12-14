import { ConfigService } from '@nestjs/config';
import { AppConfigService } from './app-config.service';

/** Saveful Savers (V8): app-config answers are unchanged while SAVERS_ENABLED is off; a PUT keeps the stored rule. */
describe('AppConfigService and the savers area', () => {
  const savedRule = { enabled: true, percent: 10, allowUserIds: ['u1'], minAppVersion: '5.0.0' };
  const stored = { key: 'redesign', version: 3, rules: { home: { enabled: true, percent: 100, allowUserIds: [] }, savers: savedRule } };
  let lastSet: Record<string, unknown> | null;
  const model = {
    findOne: () => ({ lean: async () => stored }),
    findOneAndUpdate: (_q: unknown, update: { $set: { rules: Record<string, unknown> } }) => {
      lastSet = update.$set.rules;
      return { lean: async () => ({ ...stored, rules: update.$set.rules, version: 4 }) };
    },
  };
  const svc = (enabled: string | undefined) =>
    new AppConfigService(model as never, { get: (k: string) => (k === 'SAVERS_ENABLED' ? enabled : undefined) } as ConfigService);
  beforeEach(() => (lastSet = null));

  it('SAVERS_ENABLED off (unset or false): no savers key in flags, rules or the PUT answer', async () => {
    for (const v of [undefined, 'false']) {
      const s = svc(v);
      expect((await s.getFlags({ userId: 'u1', appVersion: '5.1.0' })).redesign).not.toHaveProperty('savers');
      expect((await s.getRulesView()).rules).not.toHaveProperty('savers');
      expect((await s.updateRules({ home: { enabled: true, percent: 100 } })).rules).not.toHaveProperty('savers');
    }
  });

  it('SAVERS_ENABLED=true: the area is there and resolves per viewer', async () => {
    const s = svc('true');
    expect((await s.getFlags({ userId: 'u1', appVersion: '5.1.0' })).redesign.savers).toBe(true);
    expect((await s.getFlags({ userId: 'u2', appVersion: '5.1.0' })).redesign).toHaveProperty('savers');
    expect((await s.getRulesView()).rules.savers).toMatchObject({ enabled: true, allowUserIds: ['u1'] });
  });

  it('a PUT without savers keeps the stored savers rollout; a PUT with savers replaces it', async () => {
    await svc('false').updateRules({ home: { enabled: false, percent: 0 } });
    expect(lastSet?.savers).toMatchObject({ enabled: true, percent: 10, allowUserIds: ['u1'] });
    await svc('true').updateRules({ savers: { enabled: false, percent: 0 } });
    expect(lastSet?.savers).toMatchObject({ enabled: false, percent: 0 });
  });
});
