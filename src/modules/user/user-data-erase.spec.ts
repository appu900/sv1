import { ANONYMISED_COLLECTIONS, eraseUserData, PERSONAL_COLLECTIONS } from './user-data-erase';

const USER = '69abda666064034999a014dc';

function fakeDb(seed: Record<string, any[]> = {}) {
  const calls: { name: string; op: string; filter: any; update?: any }[] = [];
  const db = {
    collection(name: string) {
      const docs = seed[name] ?? [];
      return {
        deleteMany: async (filter: any) => {
          calls.push({ name, op: 'deleteMany', filter });
          return { deletedCount: name in PERSONAL_COLLECTIONS ? 1 : 2 };
        },
        updateMany: async (filter: any, update: any) => {
          calls.push({ name, op: 'updateMany', filter, update });
          return { modifiedCount: 1 };
        },
        find: () => ({ toArray: async () => docs }),
        findOne: async (filter: any) => {
          calls.push({ name, op: 'findOne', filter });
          return (seed[`${name}:heir`] ?? [])[0] ?? null;
        },
        updateOne: async (filter: any, update: any) => {
          calls.push({ name, op: 'updateOne', filter, update });
        },
        deleteOne: async (filter: any) => {
          calls.push({ name, op: 'deleteOne', filter });
        },
      };
    },
  };
  return { db, calls };
}

describe('eraseUserData', () => {
  it('deletes from every personal collection by the user, as id or string', async () => {
    const { db, calls } = fakeDb();

    const removed = await eraseUserData(db, USER, 'Person@Example.com');

    for (const [name, field] of Object.entries(PERSONAL_COLLECTIONS)) {
      const call = calls.find(c => c.name === name && c.op === 'deleteMany');
      expect(call).toBeDefined();
      const ids = call!.filter[field].$in;
      expect(ids.map(String)).toEqual([USER, USER]);
      expect(typeof ids[0]).toBe('string');
      expect(typeof ids[1]).toBe('object');
    }
    expect(removed.userinventoryitems).toBe(1);
    expect(removed.shoppinglists).toBe(1);
  });

  it('removes mailing-list and email records by user or by email, whatever the case', async () => {
    const { db, calls } = fakeDb();

    await eraseUserData(db, USER, ' Person@Example.com ');

    const mailing = calls.find(c => c.name === 'marketingsubscribers')!;
    const emailMatch: RegExp = mailing.filter.$or[1].email;
    expect(emailMatch.test('person@example.com')).toBe(true);
    expect(emailMatch.test('other.person@example.com')).toBe(false);
    const delivered = calls.find(c => c.name === 'emaildeliveryevents')!;
    expect(delivered.filter.$or[1].to.test('PERSON@EXAMPLE.COM')).toBe(true);
  });

  it('keeps financial records but removes the email they store', async () => {
    const { db, calls } = fakeDb();

    await eraseUserData(db, USER, 'person@example.com');

    for (const kept of ['subscriptions', 'subscription_transactions', 'subscription_periods', 'plan_gifts', 'perksordersnapshots', 'qantaspointsallocations']) {
      expect(calls.some(c => c.name === kept)).toBe(false);
    }
    const anonymised = calls.find(c => c.name === 'perksmemberships' && c.op === 'updateMany')!;
    expect(Object.keys(anonymised.update.$unset)).toEqual(ANONYMISED_COLLECTIONS.perksmemberships.unset);
  });

  it('hands an owned group to another member, or removes an empty one', async () => {
    const withHeir = fakeDb({
      communitygroups: [{ _id: 'g1' }],
      'communitygroupmembers:heir': [{ _id: 'm2', userId: 'other-user' }],
    });
    await eraseUserData(withHeir.db, USER);
    expect(withHeir.calls).toContainEqual({ name: 'communitygroups', op: 'updateOne', filter: { _id: 'g1' }, update: { $set: { ownerId: 'other-user' } } });
    expect(withHeir.calls).toContainEqual({ name: 'communitygroupmembers', op: 'updateOne', filter: { _id: 'm2' }, update: { $set: { role: 'OWNER' } } });

    const empty = fakeDb({ communitygroups: [{ _id: 'g9' }] });
    const removed = await eraseUserData(empty.db, USER);
    expect(empty.calls).toContainEqual({ name: 'communitygroups', op: 'deleteOne', filter: { _id: 'g9' } });
    expect(removed.communitygroups).toBe(1);
  });
});
