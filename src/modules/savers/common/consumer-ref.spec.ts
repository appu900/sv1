import { firstName, toConsumerRef, userIdFromConsumerRef } from './consumer-ref';

describe('consumerRef', () => {
  it('formats and parses usr_<ObjectId>', () => {
    const ref = toConsumerRef('665F1C2AB3D4E5F6A7B8C9D0');
    expect(ref).toBe('usr_665f1c2ab3d4e5f6a7b8c9d0');
    expect(userIdFromConsumerRef(ref)).toBe('665f1c2ab3d4e5f6a7b8c9d0');
  });

  it('rejects anything else', () => {
    expect(() => toConsumerRef('nope')).toThrow();
    expect(userIdFromConsumerRef('usr_123')).toBeNull();
    expect(userIdFromConsumerRef('site_1')).toBeNull();
    expect(userIdFromConsumerRef(42)).toBeNull();
  });

  it('first name is the first word of User.name', () => {
    expect(firstName('  Mia  Rossi ')).toBe('Mia');
    expect(firstName('')).toBeNull();
    expect(firstName(undefined)).toBeNull();
  });
});
