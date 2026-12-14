import { ApiProperty } from '@nestjs/swagger';
import { Matches } from 'class-validator';
import { PaginationDto } from '../common/pagination';

export class PaymentMethodIdParamDto {
  @ApiProperty({ example: 'pm_1Q…', description: 'Saved card id from the list' })
  @Matches(/^[A-Za-z0-9_-]{1,128}$/)
  id: string;
}

export class PaymentMethodDto {
  @ApiProperty({ example: 'pm_fake_mine' }) id: string;
  @ApiProperty({ example: 'visa' }) brand: string;
  @ApiProperty({ example: '4821' }) last4: string;
  @ApiProperty({ example: 8 }) expMonth: number;
  @ApiProperty({ example: 2029 }) expYear: number;
}

export class PaymentMethodsPageDto {
  @ApiProperty({ type: [PaymentMethodDto] }) rows: PaymentMethodDto[];
  @ApiProperty({ type: PaginationDto }) pagination: PaginationDto;
}
