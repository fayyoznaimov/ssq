import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsInt, IsOptional, Max, Min, ValidateIf } from 'class-validator';

/** PATCH /emails/flag: «Отметить флажком» / «Снять флажок» for the user. */
export class FlagLettersDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Отметьте письма' })
  @ArrayMaxSize(500, { message: 'Не больше 500 писем за раз' })
  @Type(() => Number)
  @IsInt({ each: true })
  ids: number[];

  @IsBoolean()
  flagged: boolean;
}

/** PATCH /emails/responsible: «Ответственный» of the letters; null takes it away. */
export class ResponsibleDto {
  @IsArray()
  @ArrayMinSize(1, { message: 'Отметьте письма' })
  @ArrayMaxSize(500, { message: 'Не больше 500 писем за раз' })
  @Type(() => Number)
  @IsInt({ each: true })
  ids: number[];

  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt({ message: 'Неверный сотрудник' })
  @Min(1)
  user_id: number | null;
}

/** PATCH /emails/:id/remind: «Напомнить, если не ответят» in `days`; null: not to remind. */
export class RemindDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @Type(() => Number)
  @IsInt({ message: 'Неверный срок напоминания' })
  @Min(1, { message: 'Напомнить можно через 1–30 дней' })
  @Max(30, { message: 'Напомнить можно через 1–30 дней' })
  days: number | null;
}
