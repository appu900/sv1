import {
  ActivityLevel,
  Gender,
  GoalType,
} from '../../database/schemas/nutrition/health-profile.schema';
import {
  ACTIVITY_FACTORS,
  calorieTarget,
  fitMacrosToCalories,
  macroCalories,
  restingEnergy,
} from './calorie-target';

// A 40-year-old woman, 165 cm, 70 kg: resting needs 1,370.25 kcal.
const woman = { gender: Gender.FEMALE, age: 40, heightCm: 165, weightKg: 70 };

describe('resting needs (Mifflin-St Jeor)', () => {
  it('matches the published equation', () => {
    expect(restingEnergy(Gender.FEMALE, 70, 165, 40)).toBeCloseTo(1370.25, 2);
    expect(restingEnergy(Gender.MALE, 80, 180, 30)).toBeCloseTo(1780, 2);
  });

  it('uses the average of the two for other genders', () => {
    const male = restingEnergy(Gender.MALE, 70, 165, 40);
    const female = restingEnergy(Gender.FEMALE, 70, 165, 40);
    expect(restingEnergy(Gender.OTHER, 70, 165, 40)).toBeCloseTo((male + female) / 2, 5);
  });
});

describe('calorieTarget', () => {
  it('counts activity level: the same person needs more the more active they are', () => {
    const at = (activityLevel: ActivityLevel) =>
      calorieTarget({ ...woman, activityLevel, goal: GoalType.MAINTAIN }).kcal;
    expect(at(ActivityLevel.SEDENTARY)).toBe(1644); // 1370.25 x 1.2
    expect(at(ActivityLevel.LIGHT)).toBe(1884); // x 1.375
    expect(at(ActivityLevel.MODERATE)).toBe(2124); // x 1.55
    expect(at(ActivityLevel.ACTIVE)).toBe(2364); // x 1.725
    expect(at(ActivityLevel.VERY_ACTIVE)).toBe(2603); // x 1.9
  });

  it('is never just resting needs for someone maintaining their weight', () => {
    for (const activityLevel of Object.values(ActivityLevel)) {
      const t = calorieTarget({ ...woman, activityLevel, goal: GoalType.MAINTAIN });
      expect(t.kcal).toBeGreaterThanOrEqual(Math.round(t.restingKcal * 1.2));
      expect(t.activityFactor).toBe(ACTIVITY_FACTORS[activityLevel]);
    }
  });

  it('takes 500 kcal off maintenance to lose weight', () => {
    const t = calorieTarget({ ...woman, activityLevel: ActivityLevel.ACTIVE, goal: GoalType.LOSE_WEIGHT });
    expect(t.adjustmentKcal).toBe(-500);
    expect(t.kcal).toBe(1864); // 2363.68 - 500
    expect(t.floorApplied).toBe(false);
  });

  it('adds 400 kcal to gain weight', () => {
    const t = calorieTarget({ ...woman, activityLevel: ActivityLevel.MODERATE, goal: GoalType.GAIN_WEIGHT });
    expect(t.kcal).toBe(2524); // 2123.89 + 400
  });

  it('never goes under 1,200 kcal (1,500 for men) when losing weight', () => {
    const small = { gender: Gender.FEMALE, age: 70, heightCm: 150, weightKg: 45 };
    const t = calorieTarget({ ...small, activityLevel: ActivityLevel.SEDENTARY, goal: GoalType.LOSE_WEIGHT });
    expect(t.kcal).toBe(1200);
    expect(t.floorApplied).toBe(true);

    const man = { gender: Gender.MALE, age: 70, heightCm: 160, weightKg: 55 };
    expect(calorieTarget({ ...man, activityLevel: ActivityLevel.SEDENTARY, goal: GoalType.LOSE_WEIGHT }).kcal).toBe(1500);
  });

  it('treats a health-condition goal as maintenance', () => {
    const maintain = calorieTarget({ ...woman, activityLevel: ActivityLevel.LIGHT, goal: GoalType.MAINTAIN });
    const condition = calorieTarget({ ...woman, activityLevel: ActivityLevel.LIGHT, goal: GoalType.HEALTH_CONDITION });
    expect(condition.kcal).toBe(maintain.kcal);
    expect(condition.adjustmentKcal).toBe(0);
  });

  it('treats a missing or unknown activity level as moderate', () => {
    const moderate = calorieTarget({ ...woman, activityLevel: ActivityLevel.MODERATE, goal: GoalType.MAINTAIN }).kcal;
    expect(calorieTarget({ ...woman, goal: GoalType.MAINTAIN }).kcal).toBe(moderate);
    expect(calorieTarget({ ...woman, activityLevel: 'athlete' as any, goal: GoalType.MAINTAIN }).kcal).toBe(moderate);
  });
});

describe('fitMacrosToCalories', () => {
  it('leaves a split that already adds up', () => {
    const macros = { protein_g: 150, carbs_g: 200, fat_g: 67 }; // 2,003 kcal
    expect(fitMacrosToCalories(macros, 2000)).toBe(macros);
  });

  it('scales a split made for a lower calorie figure, keeping its proportions', () => {
    const macros = { protein_g: 120, carbs_g: 150, fat_g: 50 }; // 1,530 kcal
    const fitted = fitMacrosToCalories(macros, 2124);
    expect(Math.abs(macroCalories(fitted) - 2124)).toBeLessThan(20);
    expect(fitted.protein_g / fitted.carbs_g).toBeCloseTo(120 / 150, 1);
  });

  it('does nothing with an empty split', () => {
    const empty = { protein_g: 0, carbs_g: 0, fat_g: 0 };
    expect(fitMacrosToCalories(empty, 2000)).toBe(empty);
  });
});
