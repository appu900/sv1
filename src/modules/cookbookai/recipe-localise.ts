/**
 * Australian wording for recipes Savi builds from a link or pasted text, and
 * removal of swaps that cannot be used measure for measure. Plain functions
 * so they can be tested.
 *
 * Client deck, 8 Dec 2026: "All-purpose flour", "flavor", and baking soda
 * offered as a swap for the same 1.5 tsp of baking powder (it is about three
 * times stronger).
 */

/** Ingredient names. [pattern, replacement]; matching keeps the first letter's case. */
const NAMES: [RegExp, string][] = [
  [/\ball[- ]purpose flour\b/gi, 'plain flour'],
  [/\bcilantro\b/gi, 'coriander'],
  [/\bbell peppers\b/gi, 'capsicums'],
  [/\bbell pepper\b/gi, 'capsicum'],
  [/\b(?:powdered|confectioners'?) sugar\b/gi, 'icing sugar'],
  [/\bsuperfine sugar\b/gi, 'caster sugar'],
  [/\bbaking soda\b/gi, 'bicarbonate of soda'],
  [/\bcorn ?starch\b/gi, 'cornflour'],
  [/\b(?:scallions|green onions)\b/gi, 'spring onions'],
  [/\b(?:scallion|green onion)\b/gi, 'spring onion'],
  [/\barugula\b/gi, 'rocket'],
  [/\bgarbanzo beans\b/gi, 'chickpeas'],
  [/\bheavy (?:whipping )?cream\b/gi, 'thickened cream'],
  [/\bground (beef|pork|lamb|chicken|turkey|veal)\b/gi, '$1 mince'],
  [/\bshrimps?\b(?! paste)/gi, 'prawns'],
];

/** Spelling only: safe for text that explains names ("also known as cilantro"). */
const SPELLING: [RegExp, string][] = [
  [/\bflavor/gi, 'flavour'],
  [/\bcolor/gi, 'colour'],
  [/\bsavory\b/gi, 'savoury'],
  [/\bfavorite/gi, 'favourite'],
  [/\byogurt/gi, 'yoghurt'],
  [/\bfiber\b/gi, 'fibre'],
  [/\bchili\b/gi, 'chilli'],
  [/\bchilies\b/gi, 'chillies'],
  [/\b(milli|centi)?liter(s?)\b/gi, '$1litre$2'],
  [/\b(carameli|tenderi|sterili|pulveri|crystalli)z(e|ed|es|ing)\b/gi, '$1s$2'],
];

function keepCase(original: string, replacement: string): string {
  return /^[A-Z]/.test(original) ? replacement.charAt(0).toUpperCase() + replacement.slice(1) : replacement;
}

/** Australian spelling and ingredient names. HTML tags are left untouched. */
export function toAustralian(text: string): string {
  return replaceWords(text, [...NAMES, ...SPELLING]);
}

/** Australian spelling, keeping ingredient names as written. HTML tags are left untouched. */
export function toAustralianSpelling(text: string): string {
  return replaceWords(text, SPELLING);
}

function replaceWords(text: string, words: [RegExp, string][]): string {
  if (!text) return text;
  return text
    .split(/(<[^>]*>)/)
    .map((part) => {
      if (part.startsWith('<')) return part;
      let out = part;
      for (const [pattern, replacement] of words) {
        out = out.replace(pattern, (match, ...groups) => {
          const filled = replacement.replace(/\$(\d)/g, (_m, n) => groups[Number(n) - 1] ?? '');
          return keepCase(match, filled);
        });
      }
      return out;
    })
    .join('');
}

const POWDER = /\bbaking powder\b/i;
const SODA = /\b(baking soda|bicarbonate of soda|bicarb(?:onate)? soda|bicarb)\b/i;

/** Raising agents are not interchangeable at the same amount. */
export function isUnequalSwap(recommended: string, alternative: string): boolean {
  return (POWDER.test(recommended) && SODA.test(alternative)) || (SODA.test(recommended) && POWDER.test(alternative));
}

const TEXT_FIELDS = ['title', 'shortDescription', 'longDescription', 'fridgeKeepTime', 'freezeKeepTime'];

/** Applies both rules to a recipe in the shape `normalizeRecipeShape` returns. */
export function localiseRecipe<T extends Record<string, any>>(recipe: T): T {
  const r: any = recipe;
  for (const field of TEXT_FIELDS) {
    if (typeof r[field] === 'string') r[field] = toAustralian(r[field]);
  }
  for (const wrapper of Array.isArray(r.components) ? r.components : []) {
    for (const key of ['prepShortDescription', 'prepLongDescription', 'choiceInstructions']) {
      if (typeof wrapper[key] === 'string') wrapper[key] = toAustralian(wrapper[key]);
    }
    for (const component of Array.isArray(wrapper.component) ? wrapper.component : []) {
      for (const key of ['componentTitle', 'componentInstructions']) {
        if (typeof component[key] === 'string') component[key] = toAustralian(component[key]);
      }
      for (const step of component.componentSteps ?? []) {
        if (typeof step.stepInstructions === 'string') step.stepInstructions = toAustralian(step.stepInstructions);
      }
      for (const required of component.requiredIngredients ?? []) {
        // Judge the swap on the original names: "baking soda" is renamed below.
        const name = String(required.ingredientName ?? '');
        required.alternativeIngredients = (required.alternativeIngredients ?? []).filter((alt: any) => {
          if (!isUnequalSwap(name, String(alt.ingredientName ?? ''))) return true;
          const ownAmount = String(alt.quantity ?? '').trim();
          return ownAmount !== '' && ownAmount !== String(required.quantity ?? '').trim() && !alt.inheritQuantity;
        });
        for (const item of [required, ...required.alternativeIngredients]) {
          for (const key of ['ingredientName', 'preparation']) {
            if (typeof item[key] === 'string') item[key] = toAustralian(item[key]);
          }
        }
      }
      for (const optional of component.optionalIngredients ?? []) {
        for (const key of ['ingredientName', 'preparation']) {
          if (typeof optional[key] === 'string') optional[key] = toAustralian(optional[key]);
        }
      }
    }
  }
  return recipe;
}
