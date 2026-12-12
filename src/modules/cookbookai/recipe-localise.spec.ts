import { isUnequalSwap, localiseRecipe, toAustralian, toAustralianSpelling } from './recipe-localise';

describe('toAustralian', () => {
  it('uses Australian ingredient names (deck: "All-purpose flour")', () => {
    expect(toAustralian('All-purpose flour')).toBe('Plain flour');
    expect(toAustralian('2 cups all purpose flour, sifted')).toBe('2 cups plain flour, sifted');
    expect(toAustralian('Chopped cilantro and bell peppers')).toBe('Chopped coriander and capsicums');
    expect(toAustralian('Ground beef with cornstarch')).toBe('Beef mince with cornflour');
    expect(toAustralian('Powdered sugar and scallions')).toBe('Icing sugar and spring onions');
  });

  it('uses Australian spelling (deck: "flavor")', () => {
    expect(toAustralian('Add any of the following to enhance the flavor of your cake.')).toBe(
      'Add any of the following to enhance the flavour of your cake.',
    );
    expect(toAustralian('Flavorful, colorful and savory yogurt')).toBe('Flavourful, colourful and savoury yoghurt');
    expect(toAustralian('Caramelized onions in 1 liter of stock')).toBe('Caramelised onions in 1 litre of stock');
  });

  it('leaves spices, pastes and other words alone', () => {
    expect(toAustralian('Ground cumin and ground black pepper')).toBe('Ground cumin and ground black pepper');
    expect(toAustralian('Shrimp paste')).toBe('Shrimp paste');
    expect(toAustralian('Plain flour')).toBe('Plain flour');
  });

  it('does not touch HTML tags', () => {
    expect(toAustralian('<span style="color: red">Great flavor</span>')).toBe('<span style="color: red">Great flavour</span>');
  });
});

describe('toAustralianSpelling', () => {
  it('fixes spelling but keeps names an ingredient page explains (deck: "savory")', () => {
    expect(toAustralianSpelling('Used in both savory and sweet dishes.')).toBe('Used in both savoury and sweet dishes.');
    expect(toAustralianSpelling('Coriander, also known as cilantro, adds flavor.')).toBe(
      'Coriander, also known as cilantro, adds flavour.',
    );
  });
});

describe('isUnequalSwap', () => {
  it('flags baking powder against baking soda, either way round', () => {
    expect(isUnequalSwap('Baking powder', 'Baking soda')).toBe(true);
    expect(isUnequalSwap('Bicarbonate of soda', 'baking powder')).toBe(true);
    expect(isUnequalSwap('Plain flour', 'Cake flour')).toBe(false);
    expect(isUnequalSwap('Baking powder', 'Self-raising flour')).toBe(false);
  });
});

describe('localiseRecipe', () => {
  const cake = () => ({
    title: 'The Best Chocolate Cake Recipe',
    longDescription: 'Rich flavor.',
    components: [
      {
        choiceInstructions: 'Pick your favorite',
        component: [
          {
            componentTitle: 'Dry ingredients',
            componentInstructions: 'Mix for color.',
            componentSteps: [{ stepInstructions: 'Sift the all-purpose flour.' }],
            requiredIngredients: [
              {
                ingredientName: 'All-purpose flour',
                quantity: '220g',
                preparation: 'sifted',
                alternativeIngredients: [{ ingredientName: 'Cake flour', quantity: '', inheritQuantity: true }],
              },
              {
                ingredientName: 'Baking powder',
                quantity: '1.5 tsp',
                alternativeIngredients: [{ ingredientName: 'Baking soda', quantity: '', inheritQuantity: true }],
              },
            ],
            optionalIngredients: [{ ingredientName: 'Cilantro', preparation: '' }],
          },
        ],
      },
    ],
  });

  it('renames ingredients and text, and drops the baking soda swap at the same amount', () => {
    const recipe = localiseRecipe(cake());
    const component = recipe.components[0].component[0];

    expect(recipe.longDescription).toBe('Rich flavour.');
    expect(recipe.components[0].choiceInstructions).toBe('Pick your favourite');
    expect(component.componentInstructions).toBe('Mix for colour.');
    expect(component.componentSteps[0].stepInstructions).toBe('Sift the plain flour.');
    expect(component.requiredIngredients[0].ingredientName).toBe('Plain flour');
    expect(component.requiredIngredients[0].alternativeIngredients).toHaveLength(1);
    expect(component.requiredIngredients[1].alternativeIngredients).toEqual([]);
    expect(component.optionalIngredients[0].ingredientName).toBe('Coriander');
  });

  it('keeps a raising-agent swap that has its own amount', () => {
    const recipe = cake();
    recipe.components[0].component[0].requiredIngredients[1].alternativeIngredients = [
      { ingredientName: 'Baking soda', quantity: '0.5 tsp', inheritQuantity: false },
    ];
    const swaps = localiseRecipe(recipe).components[0].component[0].requiredIngredients[1].alternativeIngredients;
    expect(swaps).toEqual([{ ingredientName: 'Bicarbonate of soda', quantity: '0.5 tsp', inheritQuantity: false }]);
  });
});
