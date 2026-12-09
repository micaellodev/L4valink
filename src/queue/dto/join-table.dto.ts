import { MAX_TABLES } from '../../common/constants';
import { IsInt, IsString, MinLength, MaxLength, Min, Max } from 'class-validator';

export class JoinTableDto {
    @IsInt()
    @Min(1)
    @Max(MAX_TABLES)
    tableNumber: number;

    @IsString()
    @MinLength(1)
    @MaxLength(100)
    userName: string;
}
