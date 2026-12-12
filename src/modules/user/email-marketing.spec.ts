import { UserService } from './user.service';

function makeService(email = 'Person@Example.com') {
  const marketing = { updateOne: jest.fn().mockResolvedValue({}) };
  const userModel = {
    findByIdAndUpdate: jest.fn().mockResolvedValue({ email }),
    db: { collection: jest.fn().mockReturnValue(marketing) },
  };
  const service = new UserService(userModel as any, {} as any);
  return { service, userModel, marketing };
}

const userId = '69abda666064034999a014dc';

describe('UserService.updateEmailMarketing', () => {
  it('turning email off in the app also opts them out of admin marketing sends', async () => {
    const { service, userModel, marketing } = makeService();

    await service.updateEmailMarketing(userId, false);

    expect(userModel.db.collection).toHaveBeenCalledWith('marketingsubscribers');
    expect(marketing.updateOne).toHaveBeenCalledWith(
      { email: 'person@example.com', listType: 'marketing' },
      { $set: expect.objectContaining({ isSubscribed: false, unsubscribedFrom: 'app_settings' }) },
    );
  });

  it('turning it back on opts them back in', async () => {
    const { service, marketing } = makeService();

    await service.updateEmailMarketing(userId, true);

    expect(marketing.updateOne).toHaveBeenCalledWith(
      { email: 'person@example.com', listType: 'marketing' },
      { $set: expect.objectContaining({ isSubscribed: true, unsubscribedAt: null }) },
    );
  });
});
