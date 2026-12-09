import { IsArray, IsBoolean, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePromotionDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(150)
    title: string;

    @IsString()
    @IsOptional()
    @MaxLength(500)
    description?: string;

    @IsNumber()
    @Min(0)
    @Max(10000)
    @IsOptional()
    @Type(() => Number)
    price?: number;

    @IsNumber()
    @Min(1)
    @Max(20)
    @IsOptional()
    @Type(() => Number)
    quantity?: number;

    @IsString()
    @IsOptional()
    imageUrl?: string;

    @IsBoolean()
    @IsOptional()
    @Type(() => Boolean)
    isActive?: boolean;

    @IsNumber()
    @IsOptional()
    @Type(() => Number)
    order?: number;

    @IsArray()
    @IsString({ each: true })
    @IsOptional()
    menuItemIds?: string[];
}
