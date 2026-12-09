import { IsString, IsInt, IsNumber, Min, Max, IsOptional, MaxLength, ValidateNested, ArrayMinSize, ArrayMaxSize, Matches } from 'class-validator';
import { Type } from 'class-transformer';

export class DailyInventoryEntryDto {
    @IsString()
    productId: string;

    @IsNumber()
    @Min(0)
    @Max(1_000_000)
    milliliters: number;

    @IsInt()
    @Min(0)
    @Max(100_000)
    quantity: number;
}

export class SubmitDailyInventoryDto {
    @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date debe ser AAAA-MM-DD' })
    date: string;

    @ValidateNested({ each: true })
    @Type(() => DailyInventoryEntryDto)
    @ArrayMinSize(1)
    @ArrayMaxSize(500)
    entries: DailyInventoryEntryDto[];

    @IsOptional()
    @IsString()
    @MaxLength(100)
    submittedBy?: string;
}
