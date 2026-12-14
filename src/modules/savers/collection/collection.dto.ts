import { ApiProperty } from '@nestjs/swagger';

export class CollectResponseDto {
  @ApiProperty({ example: 'COLLECTED' }) status: string;
  @ApiProperty({ format: 'date-time' }) collectedAt: string;
}

export class KitchenAddedDto {
  @ApiProperty() inventoryItemId: string;
  @ApiProperty({ example: 'Sourdough loaf' }) name: string;
  @ApiProperty({ nullable: true, example: 'Saver Bag – check contents' }) note: string | null;
}

export class PostCollectionRecipeDto {
  @ApiProperty() recipeId: string;
  @ApiProperty() title: string;
  @ApiProperty({ nullable: true }) heroImageUrl: string | null;
}

export class PostCollectionResponseDto {
  @ApiProperty({ description: 'false until sv1 has processed the collection (poll every 1–2 s, ~10 s max)' })
  ready: boolean;
  @ApiProperty({ example: 1200, description: 'What this order saved you (after any refund)' })
  celebrateSavingMinor: number;
  @ApiProperty({ example: 'AUD', nullable: true }) currency: string | null;
  @ApiProperty({ type: [KitchenAddedDto] }) kitchenAdded: KitchenAddedDto[];
  @ApiProperty({ description: 'A surprise bag: ask the person to add what was inside' }) needsManualAdd: boolean;
  @ApiProperty({ description: 'Staff handed it over: My Kitchen is filled after "I received my food"' })
  receiptAckPending: boolean;
  @ApiProperty({ type: [PostCollectionRecipeDto] }) recipes: PostCollectionRecipeDto[];
}
