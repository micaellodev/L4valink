import { IsString, IsInt, Min, Max, MinLength, MaxLength, IsOptional } from 'class-validator';

export class OrderItemDto {
    @IsString()
    @MinLength(1)
    @MaxLength(200)
    name: string;

    @IsInt()
    @Min(1)
    @Max(20)
    quantity: number;

    @IsOptional()
    @IsString()
    @MaxLength(200)
    notes?: string;
}
