import { IsDefined, IsIn, IsOptional, IsString } from 'class-validator';

export class RetireChannelDto {
  @IsString()
  @IsDefined()
  id: string;

  @IsOptional()
  @IsIn(['block', 'draft'])
  queued?: 'block' | 'draft';
}
