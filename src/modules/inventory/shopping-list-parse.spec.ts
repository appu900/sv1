import { StorageLocation } from '../../database/schemas/user-inventory.schema';
import { InventoryAiService } from './inventory-ai.service';
import { chunkLines, fallbackItem, linesToTranscript } from './shopping-list-parse';

describe('shopping-list parse helpers', () => {
  it('splits lines into groups of at most 10', () => {
    const lines = Array.from({ length: 46 }, (_, i) => i);
    expect(chunkLines(lines).map(g => g.length)).toEqual([10, 10, 10, 10, 6]);
    expect(chunkLines([])).toEqual([]);
  });

  it('writes lines the way the AI parser expects', () => {
    expect(
      linesToTranscript([{ name: 'Tomatoes', quantity: '2', unit: 'kg' }, { name: 'Eggs' }]),
    ).toBe('2 kg Tomatoes, 1 Eggs');
  });

  it('keeps a line as written when the AI cannot parse it', () => {
    expect(fallbackItem({ name: 'Ham', quantity: '200', unit: 'g', ingredientId: 'ing-1' })).toEqual({
      ingredientId: 'ing-1',
      name: 'Ham',
      quantity: 200,
      unit: 'g',
      storageLocation: StorageLocation.PANTRY,
      expiryDays: 7,
      confidence: 0,
    });
    expect(fallbackItem({ name: 'Mint', quantity: 'a bunch' })).toMatchObject({ quantity: 1, unit: 'piece' });
  });
});

describe('InventoryAiService.parseShoppingLines', () => {
  function makeService(parse: jest.Mock) {
    const service = Object.create(InventoryAiService.prototype) as InventoryAiService;
    (service as any).logger = { warn: jest.fn(), log: jest.fn(), error: jest.fn() };
    (service as any).parseVoiceTranscript = parse;
    return service;
  }

  const lines = Array.from({ length: 23 }, (_, i) => ({ name: `Item ${i}`, ingredientId: `ing-${i}` }));

  it('parses a big shop in groups and keeps every line', async () => {
    const parse = jest.fn(async (transcript: string) =>
      transcript.split(', ').map(t => ({
        name: t.replace(/^1 /, ''),
        quantity: 1,
        unit: 'piece',
        storageLocation: StorageLocation.FRIDGE,
        expiryDays: 5,
        confidence: 0.9,
      })),
    );
    const result = await makeService(parse).parseShoppingLines(lines, 'Australia', 'u1');

    expect(parse).toHaveBeenCalledTimes(3);
    expect(result).toHaveLength(23);
    expect(result[12]).toMatchObject({ name: 'Item 12', ingredientId: 'ing-12' });
  });

  it('still adds a group the AI fails on, from the lines themselves', async () => {
    const parse = jest
      .fn()
      .mockResolvedValueOnce(lines.slice(0, 10).map(l => ({ name: l.name, quantity: 1, unit: 'piece', storageLocation: StorageLocation.FRIDGE, expiryDays: 5, confidence: 1 })))
      .mockRejectedValueOnce(new Error('Unexpected end of JSON input'))
      .mockResolvedValueOnce([]);
    const result = await makeService(parse).parseShoppingLines(lines, 'Australia', 'u1');

    expect(result).toHaveLength(23);
    expect(result[10]).toMatchObject({ name: 'Item 10', ingredientId: 'ing-10', storageLocation: StorageLocation.PANTRY });
    expect(result[22]).toMatchObject({ name: 'Item 22', confidence: 0 });
  });
});
