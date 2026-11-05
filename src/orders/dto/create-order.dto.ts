import { IsInt, IsString, IsOptional, ValidateNested, ArrayMinSize, ArrayMaxSize, Min, Max, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import { OrderItemDto } from './order-item.dto';

export class CreateOrderDto {
    @IsInt()
    @Min(1)
    @Max(50)
    tableNumber: number;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    userName?: string;

    @IsOptional()
    @IsString()
    @MaxLength(100)
    workerName?: string;

    @ValidateNested({ each: true })
    @Type(() => OrderItemDto)
    @ArrayMinSize(1)
    @ArrayMaxSize(30)
    items: OrderItemDto[];
}
