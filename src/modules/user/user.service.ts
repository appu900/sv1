import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model, Types } from 'mongoose';
import { User, UserDocument } from 'src/database/schemas/user.auth.schema';
import { UserProfileDto } from './dto/user.profile.dto';
import { SavefulPreferencesDto } from '../auth/dto/saveful-preferences.dto';
import {
  UserFoodAnalyticalProfileDocument,
  UserFoodAnalyticsProfile,
} from 'src/database/schemas/user.food.analyticsProfile.schema';
import {
  UserDietaryProfile,
} from 'src/database/schemas/user-dietary-profile.schema';
import {
  UserSavefulPreferences,
} from 'src/database/schemas/user-saveful-preferences.schema';
import { deriveSavefulPreferences } from '../auth/saveful-preferences.utils';
import {
  cleanSaviVisits,
  MAX_STORED_KEYS,
  newKeys,
  parseSaviIncrements,
  SaviVisitCounts,
} from './savi-visits';
import { eraseUserData } from './user-data-erase';
import { mergeNotificationToggles } from '../notification/notification-topics';

@Injectable()
export class UserService {
  private logger = new Logger(UserService.name);
  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(UserFoodAnalyticsProfile.name)
    private readonly UserFoodProfileModel: Model<UserFoodAnalyticalProfileDocument>,
  ) {}

  async findByEmail(email: string) {
    const normalized = String(email || '').trim().toLowerCase();
    if (!normalized) return null;

    // Prefer exact lowercase match, then case-insensitive for legacy mixed-case emails
    const exact = await this.userModel.findOne({ email: normalized });
    if (exact) return exact;

    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return this.userModel.findOne({
      email: { $regex: `^${escaped}$`, $options: 'i' },
    });
  }

  async findById(userId: string) {
    if (!isValidObjectId(userId)) {
      throw new BadRequestException('Invalid userid');
    }
    const user = await this.userModel
      .findById(new Types.ObjectId(userId))
      .lean();
    if (!user) {
      throw new NotFoundException('user not found');
    }
    return user;
  }

  async create(data: Partial<User>) {
    try {
      this.logger.log('user creating with payload', data);
      return this.userModel.create(data);
    } catch (error) {
      this.logger.error('something went wrong in creatng a user', error);
      throw new InternalServerErrorException('something went wrong');
    }
  }

  async createUserFoodAnalyticsProfile(userId:Types.ObjectId) {
    const profileId = await this.UserFoodProfileModel.create({
      userId:userId
    });
    return profileId;
  }

  async updateProfile(dto: UserProfileDto, userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('invalid userId');
    const user = await this.userModel.findById(new Types.ObjectId(userId));
    if (!user) throw new BadRequestException('can not perform this operation');

    const existingDietaryProfile = user.dietaryProfile ?? ({} as Partial<UserDietaryProfile>);
    const updateData: any = {
      dietaryProfile: {
        vegType: dto.vegType ?? existingDietaryProfile.vegType ?? 'OMNI',
        dairyFree:
          dto.dairyFree ?? existingDietaryProfile.dairyFree ?? false,
        nutFree: dto.nutFree ?? existingDietaryProfile.nutFree ?? false,
        glutenFree:
          dto.glutenFree ?? existingDietaryProfile.glutenFree ?? false,
        hasDiabetes:
          dto.hasDiabetes ?? existingDietaryProfile.hasDiabetes ?? false,
        otherAllergies:
          dto.otherAllergies ?? existingDietaryProfile.otherAllergies ?? [],
        noOfAdults:
          dto.noOfAdults ?? existingDietaryProfile.noOfAdults ?? 0,
        noOfChildren:
          dto.noOfChildren ?? existingDietaryProfile.noOfChildren ?? 0,
        tastePrefrence: existingDietaryProfile.tastePrefrence ?? [],
      },
    };

    if (dto.country) {
      updateData.country = dto.country;
    }

    if (dto.timezone) {
      updateData.timezone = dto.timezone;
    }

    if (dto.pincode) {
      updateData.pincode = dto.pincode;
    }

    const result = await this.userModel
      .findByIdAndUpdate(userId, { $set: updateData }, { new: true })
      .lean();
    if (!result) {
      throw new BadRequestException('can not perform this operation');
    }
    return result;
  }

  async updateSavefulPreferences(dto: SavefulPreferencesDto, userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('invalid userId');
    const user = await this.userModel.findById(new Types.ObjectId(userId));
    if (!user) throw new BadRequestException('can not perform this operation');

    const existingPreferences =
      user.savefulPreferences ?? ({} as Partial<UserSavefulPreferences>);
    const focusAreas = dto.focusAreas ?? existingPreferences.focusAreas ?? [];
    const cadence = dto.cadence ?? existingPreferences.cadence;
    const selectedExperience =
      dto.selectedExperience ?? existingPreferences.selectedExperience;
    const weeklySurveyDay =
      dto.weeklySurveyDay ?? existingPreferences.weeklySurveyDay;
    const derivedPreferences = deriveSavefulPreferences({
      focusAreas,
      cadence,
    });

    const nextSavefulPreferences = {
      focusAreas,
      cadence,
      personalPlanKey:
        derivedPreferences.personalPlanKey ??
        existingPreferences.personalPlanKey,
      personalPlanVersion:
        derivedPreferences.personalPlanVersion ??
        existingPreferences.personalPlanVersion,
      recommendedExperience:
        derivedPreferences.recommendedExperience ??
        existingPreferences.recommendedExperience,
      selectedExperience,
      onboardingArchitectureTrack:
        derivedPreferences.onboardingArchitectureTrack ??
        existingPreferences.onboardingArchitectureTrack,
      weeklySurveyDay,
      notifications: mergeNotificationToggles(
        (existingPreferences as any).notifications,
        dto.notifications,
      ),
      updatedAt: new Date(),
    };

    const result = await this.userModel
      .findByIdAndUpdate(
        userId,
        { $set: { savefulPreferences: nextSavefulPreferences } },
        { new: true },
      )
      .lean();
    if (!result) {
      throw new BadRequestException('can not perform this operation');
    }
    return result;
  }

  async updatePasswordHash(userId: string, passwordHash: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const result = await this.userModel.findByIdAndUpdate(
      new Types.ObjectId(userId),
      { $set: { passwordHash } },
      { new: true },
    );
    if (!result) {
      throw new NotFoundException('User not found');
    }
  }

  async updateTimezone(userId: string, timezone: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid userId');
    const result = await this.userModel.findByIdAndUpdate(
      new Types.ObjectId(userId),
      { $set: { timezone } },
      { new: true },
    );
    if (!result) throw new NotFoundException('User not found');
    return { ok: true };
  }

  async updateName(userId: string, name: string) {
    return this.updateBasicProfile(userId, { name });
  }

  async updateBasicProfile(
    userId: string,
    profile: {
      name?: string;
      phoneNumber?: string | null;
      gender?: User['gender'] | null;
    },
  ) {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const updateData: Record<string, unknown> = {};
    if (profile.name !== undefined) {
      updateData.name = profile.name;
    }
    if (profile.phoneNumber !== undefined) {
      updateData.phoneNumber = profile.phoneNumber;
    }
    if (profile.gender !== undefined) {
      updateData.gender = profile.gender;
    }
    if (Object.keys(updateData).length === 0) {
      return this.findById(userId);
    }
    const result = await this.userModel
      .findByIdAndUpdate(
        new Types.ObjectId(userId),
        { $set: updateData },
        { new: true },
      )
      .lean();
    if (!result) {
      throw new NotFoundException('User not found');
    }
    return result;
  }

  async deleteUser(userId: string): Promise<void> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const _id = new Types.ObjectId(userId);
    const user = await this.userModel.findById(_id).select('email').lean();
    if (!user) {
      throw new NotFoundException('User not found');
    }
    // Their data first, then the account: if the erase fails the account is
    // still there to try again, rather than data left with no owner.
    const removed = await eraseUserData(this.userModel.db as any, userId, (user as any).email);
    await this.userModel.deleteOne({ _id });
    this.logger.log(
      `Deleted user ${userId} and their data: ${Object.entries(removed).map(([name, n]) => `${name} ${n}`).join(', ') || 'no other records'}`,
    );
  }

  async updateEmailMarketing(userId: string, isUserSubscribed: boolean): Promise<{ ok: boolean }> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const result = await this.userModel.findByIdAndUpdate(
      new Types.ObjectId(userId),
      { $set: { isUserSubscribed } },
      { new: true },
    );
    if (!result) throw new NotFoundException('User not found');

    // The admin panel's marketing sends also check this record (written by the
    // email's unsubscribe link), so keep it in step with the app's setting.
    const email = String(result.email || '').trim().toLowerCase();
    if (email) {
      await this.userModel.db.collection('marketingsubscribers').updateOne(
        { email, listType: 'marketing' },
        {
          $set: isUserSubscribed
            ? { isSubscribed: true, unsubscribedAt: null, resubscribedAt: new Date() }
            : { isSubscribed: false, unsubscribedAt: new Date(), unsubscribedFrom: 'app_settings' },
        },
      );
    }
    return { ok: true };
  }

  /**
   * Adds Savi screen visits with one atomic $inc and returns the user's
   * totals. Body shape and limits are checked in parseSaviIncrements.
   */
  async incrementSaviVisits(
    userId: string,
    increments: unknown,
  ): Promise<{ saviVisits: SaviVisitCounts }> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const clean = parseSaviIncrements(increments);
    const _id = new Types.ObjectId(userId);

    const current = await this.userModel
      .findById(_id)
      .select({ 'uiState.saviVisits': 1 })
      .lean();
    if (!current) throw new NotFoundException('User not found');

    const existing = cleanSaviVisits((current as any).uiState?.saviVisits);
    const added = newKeys(existing, clean);
    if (Object.keys(existing).length + added.length > MAX_STORED_KEYS) {
      throw new BadRequestException(
        `At most ${MAX_STORED_KEYS} screen keys can be stored`,
      );
    }

    const $inc = Object.fromEntries(
      Object.entries(clean).map(([key, n]) => [`uiState.saviVisits.${key}`, n]),
    );
    const updated = await this.userModel
      .findOneAndUpdate(
        { _id },
        { $inc },
        { new: true, projection: { 'uiState.saviVisits': 1 } },
      )
      .lean();
    if (!updated) throw new NotFoundException('User not found');
    return { saviVisits: cleanSaviVisits((updated as any).uiState?.saviVisits) };
  }

  /** Clears Savi visit counts (QA and the in-app developer menu). */
  async resetSaviVisits(userId: string): Promise<{ saviVisits: SaviVisitCounts }> {
    if (!Types.ObjectId.isValid(userId)) {
      throw new BadRequestException('Invalid userId');
    }
    const result = await this.userModel.updateOne(
      { _id: new Types.ObjectId(userId) },
      { $unset: { 'uiState.saviVisits': 1 } },
    );
    if (result.matchedCount === 0) throw new NotFoundException('User not found');
    return { saviVisits: {} };
  }
}
