import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsOptional, ValidateIf } from 'class-validator';

/**
 * POST /companies/bulk and POST /contacts/bulk: one action on the ticked clients of a list.
 *  - assign: «Назначить менеджера» — `responsible_id` (a live employee) or null (nobody) leads them;
 *    for companies `with_contacts` (default true) hands their contacts over too.
 */
export class BulkClientDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  ids: number[];

  @IsIn(['assign'])
  action: 'assign';

  @ValidateIf((o) => o.responsible_id !== null)
  @IsInt({ message: 'Не указан ответственный' })
  responsible_id: number | null;

  @IsOptional()
  @IsBoolean()
  with_contacts?: boolean;
}
