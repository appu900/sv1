import { randomInt } from 'crypto';
import {
  SAVERS_ACCOUNT_DELETION,
  SaversAccountDeletion,
} from '../savers/common/account-deletion.port';
import {
  BadRequestException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import { RedisService } from 'src/redis/redis.service';
import { RegisterUserDto } from './dto/user.register.dto';
import { UserService } from '../user/user.service';
import * as bcrypt from 'bcrypt';
import * as argon2 from 'argon2';
import { UserRole } from 'src/database/schemas/user.auth.schema';
import { UserLoginDto } from './dto/user.login.dto';
import { nanoid } from 'nanoid';
import { Model, Types } from 'mongoose';
import { EmailQueueService } from 'src/common/email';
import { ConfigService } from '@nestjs/config';
import { RequestOtpDto } from './dto/request-otp.dto';
import { VerifyOtpDto } from './dto/verify-otp.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SavefulPreferencesDto } from './dto/saveful-preferences.dto';

import { UserEventService } from '../user-events/user-event.service';
import { UserEventType } from '../../database/schemas/user-event.schema';
import { ReferralAttributionService } from '../referral/referral-attribution.service';
import { cleanSaviVisits } from '../user/savi-visits';
import {
  Gender,
  HealthProfile,
  HealthProfileDocument,
} from '../../database/schemas/nutrition/health-profile.schema';

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  constructor(
    private readonly jwt: JwtService,
    private readonly redis: RedisService,
    private readonly userService: UserService,
    private readonly emailQueue: EmailQueueService,
    private readonly config: ConfigService,
    @InjectModel(HealthProfile.name)
    private readonly healthProfileModel: Model<HealthProfileDocument>,
    private readonly userEventService: UserEventService,
    private readonly referralAttributionService: ReferralAttributionService,
    @Optional()
    @Inject(SAVERS_ACCOUNT_DELETION)
    private readonly saversDeletion?: SaversAccountDeletion,
  ) {}

  private generateAccessToken(userId: string, role: string, sessionId: string) {
    return this.jwt.sign({ sub: userId, sid: sessionId, role: role });
  }

  private generateOTP(): string {
    return randomInt(100000, 1000000).toString();
  }

  private async verifyAndMigratePassword(
    password: string,
    storedHash: string,
    userId: string,
  ): Promise<boolean> {
    let valid = false;

    if (storedHash.startsWith('$argon2')) {
      valid = await argon2.verify(storedHash, password);
      if (valid) {
        const bcryptHash = await bcrypt.hash(password, 10);
        await this.userService.updatePasswordHash(userId, bcryptHash);
        this.logger.log(`[Migration] Re-hashed argon2 → bcrypt for user ${userId}`);
      }
    } else {
      valid = await bcrypt.compare(password, storedHash);
    }

    return valid;
  }

  async requestOTP(dto: RequestOtpDto) {
    this.logger.log('=== REQUEST OTP START ===');
    this.logger.log(`Email: ${dto.email}`);
    this.logger.log(`Name: ${dto.name}`);
    
    if (dto.password !== dto.confirmPassword) {
      this.logger.warn('Password mismatch');
      throw new BadRequestException('Passwords do not match');
    }

    this.logger.log('Checking if user exists...');
    const existing = await this.userService.findByEmail(dto.email);
    if (existing) {
      this.logger.warn(`Email already registered: ${dto.email}`);
      throw new BadRequestException('Email already registered');
    }

    this.logger.log('Checking rate limit...');
    const requestCount = await this.redis.incrementOTPRequests(dto.email, 3600);
    this.logger.log(`OTP request count for ${dto.email}: ${requestCount}/5`);
    if (requestCount > 5) {
      const env = this.config.get<string>('NODE_ENV') || process.env.NODE_ENV;
      if (env !== 'production') {
        this.logger.warn('Rate limit exceeded in dev; resetting and proceeding');
        await this.redis.resetOTPRequests(dto.email);
      } else {
        this.logger.warn('Rate limit exceeded');
        throw new BadRequestException('Too many OTP requests. Please try again later.');
      }
    }

    const otp = this.generateOTP();
    const otpExpiry = 10;
    this.logger.log(
      `Generated OTP for ${dto.email} (expires in ${otpExpiry} min)`,
    );

    this.logger.log('Preparing pending signup data...');
    const pendingData = {
      email: dto.email,
      name: dto.name,
      password: dto.password,
      country: dto.country,
      stateCode: dto.stateCode,
      vegType: dto.vegType,
      dairyFree: dto.dairyFree,
      nutFree: dto.nutFree,
      glutenFree: dto.glutenFree,
      hasDiabetes: dto.hasDiabetes,
      otherAllergies: dto.otherAllergies,
      noOfAdults: dto.noOfAdults,
      noOfChildren: dto.noOfChildren,
      tastePreference: dto.tastePreference,
      referralCode: dto.referralCode,
      referralSource: dto.referralSource,
    };
    // Deliver before storing: when the send is rate-limited we must leave any
    // previously issued code and its pending signup intact, otherwise the code
    // already sitting in the user's inbox is invalidated and no replacement
    // ever arrives.
    this.logger.log('Sending OTP email...');
    const otpSent = await this.emailQueue.queueOTPEmail(
      dto.email,
      otp,
      otpExpiry,
    );
    if (!otpSent) {
      this.logger.warn(`OTP email rate-limited for ${dto.email}`);
      throw new BadRequestException(
        'A code was sent moments ago. Please check your inbox, or wait a minute before requesting another.',
      );
    }

    this.logger.log('Storing OTP and pending signup data...');
    await this.redis.setOTP(dto.email, otp, otpExpiry * 60);
    await this.redis.setPendingSignup(dto.email, pendingData, 15 * 60);

    this.logger.log('=== REQUEST OTP END ===');
    return {
      success: true,
      message: 'OTP sent to your email',
      expiresIn: `${otpExpiry} minutes`,
    };
  }

  async verifyOTP(dto: VerifyOtpDto) {
    const storedOTP = await this.redis.getOTP(dto.email);
    if (!storedOTP) {
      throw new BadRequestException('OTP expired or invalid');
    }

    if (storedOTP !== dto.otp) {
      throw new BadRequestException('Invalid OTP');
    }

    const pendingData = await this.redis.getPendingSignup(dto.email);
    if (!pendingData) {
      throw new BadRequestException('Signup session expired. Please request a new OTP.');
    }

    const passwordHash = await bcrypt.hash(pendingData.password, 10);

    const dietaryProfile = (pendingData.vegType || pendingData.dairyFree || pendingData.nutFree || pendingData.glutenFree || pendingData.hasDiabetes || pendingData.otherAllergies || pendingData.noOfAdults !== undefined || pendingData.noOfChildren !== undefined || pendingData.tastePreference)
      ? {
          vegType: pendingData.vegType || 'OMNI',
          dairyFree: pendingData.dairyFree || false,
          nutFree: pendingData.nutFree || false,
          glutenFree: pendingData.glutenFree || false,
          hasDiabetes: pendingData.hasDiabetes || false,
          otherAllergies: pendingData.otherAllergies || [],
          noOfAdults: pendingData.noOfAdults || 0,
          noOfChildren: pendingData.noOfChildren || 0,
          tastePrefrence: pendingData.tastePreference || [],
        }
      : undefined;

    // Create user
    const user = await this.userService.create({
      email: pendingData.email,
      passwordHash,
      name: pendingData.name,
      role: UserRole.USER,
      country: pendingData.country,
      stateCode: pendingData.stateCode,
      dietaryProfile,
    });

    // Create user food analytics profile
    const userFoodProfileId = await this.userService.createUserFoodAnalyticsProfile(user._id);

    if (pendingData.referralCode) {
      // Never throws: a bad referral code must not fail account creation.
      await this.referralAttributionService.bindSafely(
        user._id.toString(),
        pendingData.referralCode,
        pendingData.referralSource ?? 'signup',
      );
    }

    // Generate session and tokens for auto-login
    const sessionId = nanoid();
    await this.redis.setSession(sessionId, user._id.toString(), 60 * 60 * 24 * 7);
    await this.redis.addUserSession(user._id.toString(), sessionId, 60 * 60 * 24 * 7);
    const accessToken = this.generateAccessToken(
      user._id.toString(),
      user.role,
      sessionId,
    );
    
    const refreshToken = this.jwt.sign(
      { sub: user._id.toString(), sid: sessionId, role: user.role, type: 'refresh' },
      { expiresIn: '7d' }
    );

    // Clean up Redis
    await this.redis.deleteOTP(dto.email);
    await this.redis.deletePendingSignup(dto.email);

    // Queue welcome email (non-blocking — processed by BullMQ worker)
    await this.emailQueue.queueWelcomeEmail(dto.email, user.name);

    return {
      success: true,
      message: 'Account created successfully',
      accessToken,
      refreshToken,
      user: {
        id: user._id.toString(),
        email: user.email,
        name: user.name,
        role: user.role,
        analyticsProfileId: userFoodProfileId,
      },
    };
  }

  async register(dto: RegisterUserDto) {
    const existing = await this.userService.findByEmail(dto.email);
    if (existing) throw new BadRequestException('email already registered');
    const passwordhash = await bcrypt.hash(dto.password, 10);
    
    // Build dietary profile if any fields are provided
    const dietaryProfile = (dto.vegType || dto.dairyFree || dto.nutFree || dto.glutenFree || dto.hasDiabetes || dto.otherAllergies || dto.noOfAdults !== undefined || dto.noOfChildren !== undefined || dto.tastePreference)
      ? {
          vegType: dto.vegType || 'OMNI',
          dairyFree: dto.dairyFree || false,
          nutFree: dto.nutFree || false,
          glutenFree: dto.glutenFree || false,
          hasDiabetes: dto.hasDiabetes || false,
          otherAllergies: dto.otherAllergies || [],
          noOfAdults: dto.noOfAdults || 0,
          noOfChildren: dto.noOfChildren || 0,
          tastePrefrence: dto.tastePreference || [],
        }
      : undefined;

    const user = await this.userService.create({
      email: dto.email,
      passwordHash: passwordhash,
      name: dto.name,
      // Public signup always creates a USER; chefs and admins are created by admins.
      role: UserRole.USER,
      country: dto.country,
      stateCode: dto.stateCode,
      dietaryProfile,
    });

    // Generate session and token for auto-login after signup
    const sessionId = nanoid();
    await this.redis.setSession(sessionId, user._id.toString(), 60 * 60 * 24 * 7);
    await this.redis.addUserSession(user._id.toString(), sessionId, 60 * 60 * 24 * 7);
    const accessToken = this.generateAccessToken(
      user._id.toString(),
      user.role,
      sessionId,
    );
    
    // Generate refresh token
    const refreshToken = this.jwt.sign(
      { sub: user._id.toString(), sid: sessionId, role: user.role, type: 'refresh' },
      { expiresIn: '7d' }
    );

    // ** create user foodanalytics profile

    const userFoodProfileId = await this.userService.createUserFoodAnalyticsProfile(user._id)

    // Record funnel event: signup_complete (idempotent)
    void this.userEventService.recordFirst(
      user._id.toString(),
      UserEventType.SIGNUP_COMPLETE,
      { role: user.role, country: user.country },
    );

    return {
      success: true,
      message: 'user created sucessfully',
      accessToken,
      refreshToken,
      user: {
        id: user._id.toString(),
        email: user.email,
        name: user.name,
        role: user.role,
        analyticsProfileId:userFoodProfileId
      },
      
    };
  }

  async login(dto: UserLoginDto) {
    const user = await this.userService.findByEmail(dto.email);
    if (!user) {
      throw new UnauthorizedException('No account found with this email. Please sign up to get started.');
    }
    const isPasswordValid = await this.verifyAndMigratePassword(
      dto.password,
      user.passwordHash,
      user._id.toString(),
    );
    if (!isPasswordValid)
      throw new UnauthorizedException('Incorrect password. Please try again or use Forgot Password.');
    const sessionId = nanoid();
    await this.redis.setSession(sessionId, user._id.toString(), 60 * 60 * 24 * 7);
    await this.redis.addUserSession(user._id.toString(), sessionId, 60 * 60 * 24 * 7);
    const accessToken = this.generateAccessToken(
      user._id.toString(),
      user.role,
      sessionId,
    );
    
    const refreshToken = this.jwt.sign(
      { sub: user._id.toString(), sid: sessionId, role: user.role, type: 'refresh' },
      { expiresIn: '7d' }
    );
    
    return {
      success: true,
      message: 'login sucessful',
      accessToken,
      refreshToken,
      user: {
        id: user._id.toString(),
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  async refreshToken(refreshToken: string) {
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh token required');
    }

    try {
      const payload = this.jwt.verify(refreshToken);
      
      if (payload.type !== 'refresh') {
        throw new UnauthorizedException('Invalid token type');
      }

      const userId = await this.redis.getSession(payload.sid);
      if (!userId) {
        throw new UnauthorizedException('Session expired');
      }

      const user = await this.userService.findById(payload.sub);
      if (!user) {
        throw new UnauthorizedException('User not found');
      }

      const newSessionId = nanoid();
      await this.redis.setSession(newSessionId, user._id.toString(), 60 * 60 * 24 * 7);
      await this.redis.addUserSession(user._id.toString(), newSessionId, 60 * 60 * 24 * 7);
      
      const newAccessToken = this.generateAccessToken(
        user._id.toString(),
        user.role,
        newSessionId,
      );
      
      const newRefreshToken = this.jwt.sign(
        { sub: user._id.toString(), sid: newSessionId, role: user.role, type: 'refresh' },
        { expiresIn: '7d' }
      );

      return {
        success: true,
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      };
    } catch (error) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
  }

  async loginWithRole(dto: UserLoginDto, requiredRole: UserRole) {
    const user = await this.userService.findByEmail(dto.email);
    if (!user) {
      throw new UnauthorizedException('Invalid Credentials');
    }
    
    if (user.role !== requiredRole) {
      throw new UnauthorizedException(`Access denied. This login is only for ${requiredRole.toLowerCase()}s.`);
    }
    
    const isPasswordValid = await this.verifyAndMigratePassword(
      dto.password,
      user.passwordHash,
      user._id.toString(),
    );
    if (!isPasswordValid)
      throw new UnauthorizedException('Invalid Credentials');
    
    const sessionId = nanoid();
    await this.redis.setSession(sessionId, user._id.toString(), 60 * 60 * 24 * 7);
    await this.redis.addUserSession(user._id.toString(), sessionId, 60 * 60 * 24 * 7);
    const accessToken = this.generateAccessToken(
      user._id.toString(),
      user.role,
      sessionId,
    );
    
    return {
      success: true,
      message: 'login successful',
      accessToken,
      user: {
        id: user._id.toString(),
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    this.logger.log(`[ForgotPassword] Request for: ${dto.email}`);

    const user = await this.userService.findByEmail(dto.email);
    if (!user) {
      this.logger.warn(`[ForgotPassword] Email not found: ${dto.email}`);
      throw new BadRequestException('No account found with this email. Please check the address or sign up.');
    }

    if (user.role !== UserRole.USER) {
      this.logger.warn(`[ForgotPassword] Non-user role attempted reset: ${user.role}`);
      throw new BadRequestException('No account found with this email. Please check the address or sign up.');
    }

    const otp = this.generateOTP();
    const expiryMinutes = 15;

    // Deliver before storing: when the send is rate-limited we must leave the
    // previously issued code intact, otherwise the code already sitting in the
    // user's inbox is invalidated and no replacement ever arrives — locking
    // them out for the full expiry window.
    const resetSent = await this.emailQueue.queuePasswordResetEmail(
      dto.email,
      otp,
      expiryMinutes,
    );
    if (!resetSent) {
      this.logger.warn(`[ForgotPassword] Rate-limited for: ${dto.email}`);
      throw new BadRequestException(
        'A reset code was sent moments ago. Please check your inbox, or wait a minute before requesting another.',
      );
    }

    await this.redis.set(`auth:reset-otp:${dto.email}`, otp, expiryMinutes * 60);

    return { success: true, message: 'If this email is registered, a reset code has been sent.' };
  }

  async resetPassword(dto: ResetPasswordDto) {
    this.logger.log(`[ResetPassword] Attempting for: ${dto.email}`);

    if (dto.newPassword !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const attempts = await this.redis.incrementResetAttempts(dto.email);
    if (attempts > 5) {
      // The count runs for 15 minutes from the first try; a new code does not reset it.
      throw new BadRequestException('Too many attempts. Please wait 15 minutes, then try again.');
    }

    const storedOtp = await this.redis.get<string>(`auth:reset-otp:${dto.email}`);
    if (!storedOtp) {
      // The code works once. Tapping Reset again after it worked (5 Dec 2026)
      // used to say "expired or invalid" though the password had changed.
      const usedOtp = await this.redis.get<string>(`auth:reset-otp-used:${dto.email}`);
      if (usedOtp && usedOtp === dto.otp) {
        throw new BadRequestException(
          'This code has already been used and your password has been changed. Please sign in with your new password.',
        );
      }
      throw new BadRequestException('OTP expired or invalid. Please request a new one.');
    }

    if (storedOtp !== dto.otp) {
      throw new BadRequestException('Invalid OTP. Please check the code and try again.');
    }

    const user = await this.userService.findByEmail(dto.email);
    if (!user) {
      throw new BadRequestException('Invalid request.');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userService.updatePasswordHash(user._id.toString(), passwordHash);

    await this.redis.deleteAllUserSessions(user._id.toString());

    await Promise.all([
      this.redis.del(`auth:reset-otp:${dto.email}`),
      this.redis.set(`auth:reset-otp-used:${dto.email}`, dto.otp, 15 * 60),
      this.redis.deleteResetAttempts(dto.email),
    ]);

    this.logger.log(`[ResetPassword] Password reset successful for: ${dto.email}`);
    return { success: true, message: 'Password reset successfully. Please log in with your new password.' };
  }

  async getProfile(userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('invalid userId');
    const objectId = new Types.ObjectId(userId);
    const [user, healthProfile] = await Promise.all([
      this.userService.findById(userId),
      this.healthProfileModel
        .findOne({ userId: objectId })
        .select({ gender: 1 })
        .lean(),
    ]);
    if (!user) throw new UnauthorizedException();
    const { firstName, lastName } = this.splitName(user.name);
    const resolvedGender =
      ((user as any).gender as Gender | undefined) ??
      (healthProfile?.gender as Gender | undefined) ??
      null;
    return {
      id: user._id.toString(),
      _id: user._id,
      email: user.email,
      name: user.name,
      first_name: firstName,
      last_name: lastName || null,
      phone_number: (user as any).phoneNumber ?? null,
      gender: resolvedGender,
      role: user.role,
      country: user.country,
      stateCode: user.stateCode,
      pincode: (user as any).pincode || null,

      inserted_at: (user as any).createdAt, 
      app_joined_at: (user as any).createdAt, 
      
      vegType: user.dietaryProfile?.vegType || 'OMNI',
      dairyFree: user.dietaryProfile?.dairyFree || false,
      nutFree: user.dietaryProfile?.nutFree || false,
      glutenFree: user.dietaryProfile?.glutenFree || false,
      hasDiabetes: user.dietaryProfile?.hasDiabetes || false,
      otherAllergies: user.dietaryProfile?.otherAllergies || [],
      noOfAdults: user.dietaryProfile?.noOfAdults,
      noOfChildren: user.dietaryProfile?.noOfChildren,
      tastePreference: user.dietaryProfile?.tastePrefrence || [],
      
      dietaryProfile: user.dietaryProfile,
      savefulPreferences: user.savefulPreferences || null,
      isUserSubscribed: user.isUserSubscribed !== false,
      uiState: {
        saviVisits: cleanSaviVisits((user as any).uiState?.saviVisits),
      },
    };
  }

  async updateSavefulPreferences(userId: string, dto: SavefulPreferencesDto) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid userId');

    await this.userService.updateSavefulPreferences(dto, userId);
    return this.getProfile(userId);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('Invalid userId');

    const updates: {
      name?: string;
      phoneNumber?: string | null;
      gender?: Gender | null;
    } = {};
    if (dto.first_name !== undefined || dto.last_name !== undefined) {
      const currentUser = await this.userService.findById(userId);
      const existingName = this.splitName(currentUser.name);
      const firstName = (dto.first_name ?? existingName.firstName).trim();
      const lastName = (dto.last_name ?? existingName.lastName).trim();
      const nextName = [firstName, lastName].filter(Boolean).join(' ').trim();
      if (!nextName) {
        throw new BadRequestException('Name is required');
      }
      updates.name = nextName;
    } else if (dto.name !== undefined) {
      const nextName = dto.name.trim();
      if (!nextName) {
        throw new BadRequestException('Name is required');
      }
      updates.name = nextName;
    }
    if (dto.phone_number !== undefined) {
      const phoneNumber = dto.phone_number.trim();
      updates.phoneNumber = phoneNumber || null;
    }
    if (dto.gender !== undefined) {
      updates.gender = dto.gender;
    }
    if (Object.keys(updates).length > 0) {
      await this.userService.updateBasicProfile(userId, updates);
    }

    return this.getProfile(userId);
  }

  private splitName(name?: string | null) {
    const parts = (name ?? '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    return {
      firstName: parts[0] ?? '',
      lastName: parts.slice(1).join(' '),
    };
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
    this.logger.log(`[ChangePassword] userId: ${userId}`);

    if (dto.newPassword !== dto.confirmNewPassword) {
      throw new BadRequestException('Passwords do not match');
    }

    const user = await this.userService.findById(userId);
    if (!user) throw new UnauthorizedException('User not found');

    const isCurrentValid = await this.verifyAndMigratePassword(dto.currentPassword, user.passwordHash, userId);
    if (!isCurrentValid) {
      throw new BadRequestException('Current password is incorrect');
    }

    const newHash = await bcrypt.hash(dto.newPassword, 10);
    await this.userService.updatePasswordHash(userId, newHash);

    this.logger.log(`[ChangePassword] Password updated for userId: ${userId}`);
    return { success: true, message: 'Password updated successfully' };
  }

  async deleteAccount(userId: string): Promise<{ success: boolean; message: string }> {
    this.logger.log(`[DeleteAccount] Deleting account for userId: ${userId}`);

    const user = await this.userService.findById(userId);
    if (!user) throw new UnauthorizedException('User not found');

    const { email, name } = user;

    await this.redis.deleteAllUserSessions(userId);

    // Saveful Savers: anonymise at svforb and remove Savers data first (never throws; retried in the background).
    await this.saversDeletion?.beforeDelete(userId);

    await this.userService.deleteUser(userId);

    this.logger.log(`[DeleteAccount] Account deleted for ${email}`);

    await this.emailQueue.queueAccountDeletionEmail(email, name);

    return { success: true, message: 'Account deleted successfully' };
  }


  async getOnboarding(userId: string) {
    if (!Types.ObjectId.isValid(userId))
      throw new BadRequestException('invalid userId');
    const user = await this.userService.findById(userId);
    if (!user) throw new UnauthorizedException();

    if (!user.country) {
      return { onboarding: null };
    }

    return {
      onboarding: {
        suburb: user.country,
        postcode: (user as any).pincode ?? '',
        no_of_people: {
          adults: user.dietaryProfile?.noOfAdults ?? 0,
          children: user.dietaryProfile?.noOfChildren ?? 0,
        },
        dietary_requirements: [],
        allergies: user.dietaryProfile?.otherAllergies ?? [],
        taste_preference: user.dietaryProfile?.tastePrefrence ?? [],
        track_survey_day: user.savefulPreferences?.weeklySurveyDay ?? 'monday',
        saveful_preferences: user.savefulPreferences ?? undefined,
      },
    };
  }
}
