import {
  ActivityLevel,
  Gender,
  GoalType,
} from '../../database/schemas/nutrition/health-profile.schema';

/**
 * The daily calorie target, worked out one way everywhere so it can be read,
 * tested and reviewed by a dietitian:
 *
 *   1. Resting needs (Mifflin-St Jeor):
 *        men    10 x kg + 6.25 x cm - 5 x age + 5
 *        women  10 x kg + 6.25 x cm - 5 x age - 161
 *        other  the average of the two
 *   2. Maintenance = resting needs x activity factor (below).
 *   3. Goal: lose weight = maintenance - 500, and never under 1,500 kcal for
 *      men or 1,200 kcal for anyone else; gain weight = maintenance + 400;
 *      maintain or a health condition = maintenance.
 *
 * The figure used to come from an AI model that was asked to apply this, and
 * it often came out near resting needs, as if activity had not been counted.
 */
export const ACTIVITY_FACTORS: Record<ActivityLevel, number> = {
  [ActivityLevel.SEDENTARY]: 1.2,
  [ActivityLevel.LIGHT]: 1.375,
  [ActivityLevel.MODERATE]: 1.55,
  [ActivityLevel.ACTIVE]: 1.725,
  [ActivityLevel.VERY_ACTIVE]: 1.9,
};

export const WEIGHT_LOSS_DEFICIT_KCAL = 500;
export const WEIGHT_GAIN_SURPLUS_KCAL = 400;

export interface CalorieTargetInput {
  gender: Gender;
  age: number;
  heightCm: number;
  weightKg: number;
  activityLevel?: ActivityLevel;
  goal: GoalType;
}

export interface CalorieTarget {
  /** Energy used at rest (BMR), unrounded. */
  restingKcal: number;
  activityLevel: ActivityLevel;
  activityFactor: number;
  /** Resting needs x activity factor (TDEE), unrounded. */
  maintenanceKcal: number;
  /** -500 to lose weight, +400 to gain, otherwise 0. */
  adjustmentKcal: number;
  /** True when the weight-loss floor (1,500 / 1,200) set the figure. */
  floorApplied: boolean;
  /** The daily target, rounded to a whole number. */
  kcal: number;
}

export function restingEnergy(gender: Gender, weightKg: number, heightCm: number, age: number): number {
  const male = 10 * weightKg + 6.25 * heightCm - 5 * age + 5;
  const female = 10 * weightKg + 6.25 * heightCm - 5 * age - 161;
  if (gender === Gender.MALE) return male;
  if (gender === Gender.FEMALE) return female;
  return (male + female) / 2;
}

export function calorieTarget(input: CalorieTargetInput): CalorieTarget {
  const restingKcal = restingEnergy(input.gender, input.weightKg, input.heightCm, input.age);
  // A level the list does not know is treated as moderate, as a missing one is.
  const activityLevel =
    input.activityLevel && ACTIVITY_FACTORS[input.activityLevel] ? input.activityLevel : ActivityLevel.MODERATE;
  const activityFactor = ACTIVITY_FACTORS[activityLevel];
  const maintenanceKcal = restingKcal * activityFactor;

  let adjustmentKcal = 0;
  if (input.goal === GoalType.LOSE_WEIGHT) adjustmentKcal = -WEIGHT_LOSS_DEFICIT_KCAL;
  else if (input.goal === GoalType.GAIN_WEIGHT) adjustmentKcal = WEIGHT_GAIN_SURPLUS_KCAL;

  let kcal = maintenanceKcal + adjustmentKcal;
  let floorApplied = false;
  if (input.goal === GoalType.LOSE_WEIGHT) {
    const floor = input.gender === Gender.MALE ? 1500 : 1200;
    if (kcal < floor) {
      kcal = floor;
      floorApplied = true;
    }
  }

  return {
    restingKcal,
    activityLevel,
    activityFactor,
    maintenanceKcal,
    adjustmentKcal,
    floorApplied,
    kcal: Math.round(kcal),
  };
}

export interface Macros {
  protein_g: number;
  carbs_g: number;
  fat_g: number;
}

/** Energy in a set of macros: 4 kcal per gram of protein and carbs, 9 for fat. */
export const macroCalories = (m: Macros): number => 4 * m.protein_g + 4 * m.carbs_g + 9 * m.fat_g;

/**
 * Keeps a suggested protein / carbs / fat split in step with the calorie
 * target: when the split adds up to more than 5% away from the target, each
 * part is scaled by the same amount so the proportions are kept.
 */
export function fitMacrosToCalories(macros: Macros, kcal: number): Macros {
  const total = macroCalories(macros);
  if (!(total > 0) || !(kcal > 0)) return macros;
  if (Math.abs(total - kcal) / kcal <= 0.05) return macros;
  const scale = kcal / total;
  return {
    protein_g: Math.round(macros.protein_g * scale),
    carbs_g: Math.round(macros.carbs_g * scale),
    fat_g: Math.round(macros.fat_g * scale),
  };
}
