import { CookbookaiWorker } from './cookbookai.worker';

/**
 * A recipe must not be lost because its "ready" notification could not be
 * sent. People who have not allowed notifications have no device token, and
 * the notification service throws for them.
 */
describe('CookbookaiWorker', () => {
  const noTokens = new Error('No active mobile device tokens found for this audience');

  function build(overrides: Record<string, any> = {}) {
    const service = {
      generateRecipeFromIngredients: jest.fn().mockResolvedValue({ success: true, data: { title: 'Pumpkin salad' } }),
      extractRecipeWithAI: jest.fn().mockResolvedValue({ success: true, data: { title: 'Butter chicken' } }),
      updatePendingRecipe: jest.fn().mockResolvedValue({ success: true, data: { _id: 'r1', title: 'Saved recipe' } }),
      createRecipe: jest.fn().mockResolvedValue({ success: true, data: { _id: 'r2', title: 'Saved recipe' } }),
      updateRecipeSource: jest.fn().mockResolvedValue(null),
      setRecipeStatus: jest.fn().mockResolvedValue(null),
      ...overrides.service,
    };
    const notifications = {
      sendToUser: jest.fn().mockRejectedValue(noTokens),
      ...overrides.notifications,
    };
    const worker = new CookbookaiWorker(service as any, notifications as any);
    (worker as any).logger = { log: jest.fn(), warn: jest.fn(), error: jest.fn() };
    return { worker, service, notifications };
  }

  const fromIngredients = {
    id: 'j1',
    data: { type: 'generate-from-ingredients', userId: 'u1', recipeId: 'r1', ingredients: ['pumpkin', 'chickpeas'] },
  } as any;
  const fromLink = { id: 'j2', data: { type: 'extract', userId: 'u1', recipeId: 'r1', message: 'https://example.com/recipe' } } as any;

  it('keeps a recipe made from ingredients when the person cannot be notified', async () => {
    const { worker, service, notifications } = build();
    await expect(worker.process(fromIngredients)).resolves.toBeUndefined();
    expect(service.updatePendingRecipe).toHaveBeenCalledTimes(1);
    expect(notifications.sendToUser).toHaveBeenCalledTimes(1);
    expect(service.setRecipeStatus).not.toHaveBeenCalled();
  });

  it('keeps a recipe made from a link when the person cannot be notified', async () => {
    const { worker, service } = build();
    await expect(worker.process(fromLink)).resolves.toBeUndefined();
    expect(service.updatePendingRecipe).toHaveBeenCalledTimes(1);
    expect(service.setRecipeStatus).not.toHaveBeenCalled();
  });

  it('still notifies people who can be reached', async () => {
    const { worker, notifications } = build({
      notifications: { sendToUser: jest.fn().mockResolvedValue({ notificationId: 'n1' }) },
    });
    await worker.process(fromIngredients);
    expect(notifications.sendToUser).toHaveBeenCalledWith(
      'u1',
      expect.stringContaining('Ready'),
      expect.stringContaining('Saved recipe'),
      expect.objectContaining({ action: 'recipe_added', recipeId: 'r1' }),
      expect.any(String),
    );
  });

  it('marks the recipe failed, once and without a retry, when the AI cannot make it', async () => {
    const { worker, service } = build({
      service: { generateRecipeFromIngredients: jest.fn().mockResolvedValue({ success: false, message: 'no' }) },
    });
    await expect(worker.process(fromIngredients)).resolves.toBeUndefined();
    expect(service.setRecipeStatus).toHaveBeenCalledWith('r1', 'u1', 'rejected');
    expect(service.updatePendingRecipe).not.toHaveBeenCalled();
  });

  it('still fails the job for a real error, so it is retried', async () => {
    const { worker, service } = build({
      service: { updatePendingRecipe: jest.fn().mockRejectedValue(new Error('database down')) },
    });
    await expect(worker.process(fromIngredients)).rejects.toThrow('database down');
    expect(service.setRecipeStatus).toHaveBeenCalledWith('r1', 'u1', 'rejected');
  });
});
