import { PaginationRequestDto } from '../../helper/dto/pagination.dto';
import {
  IsArray,
  IsBooleanString,
  IsDateString,
  IsNumberString,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';

export class SearchEmailDto extends PaginationRequestDto {
  @IsOptional()
  @IsString()
  @Length(2, 255)
  from: string;

  @IsOptional()
  @IsString()
  subject: string;

  @IsOptional()
  @IsString()
  deal_label: string;

  @IsOptional()
  @IsBooleanString()
  outgoing: string;

  @IsOptional()
  @IsDateString()
  from_date: string;

  @IsOptional()
  @IsDateString()
  till_date: string;

  @IsOptional()
  @IsArray()
  @IsNumberString(undefined, { each: true })
  stages: number[];

  @IsOptional()
  @IsBooleanString()
  read: string;

  @IsOptional()
  @IsBooleanString()
  with_deal: string;

  @IsOptional()
  @IsBooleanString()
  with_attachments: string;

  @IsOptional()
  @IsBooleanString()
  is_spam: string;

  /** "true": the letters deleted in the CRM and those in the Trash mailbox («Удалённые») */
  @IsOptional()
  @IsBooleanString()
  deleted: string;

  @IsOptional()
  @IsString()
  email_to: string;

  /** "true": letters of clients (in a deal, from a contact or a company address); "false": «Неразобранные» */
  @IsOptional()
  @IsBooleanString()
  of_client: string;

  /** "true": «Архив»; otherwise the archived letters are not in «Входящие» / «Отправленные» */
  @IsOptional()
  @IsBooleanString()
  archived: string;

  /** a folder of the user's own («Мои папки»): its letters, archived ones too */
  @IsOptional()
  @IsNumberString()
  folder_id: string;

  /** one row per conversation (its newest letter of the list, with thread_count / thread_ids / thread_unread) */
  @IsOptional()
  @IsBooleanString()
  threads: string;

  /** «Поиск»: every word in the sender, the subject, the text, the recipients or the names of the files */
  @IsOptional()
  @IsString()
  @Length(1, 200)
  search: string;

  /** «Отмеченные флажком» by the user (archived letters too) */
  @IsOptional()
  @IsBooleanString()
  flagged: string;

  /** «Назначенные мне» ("me") or a staff member's id: the letters they are responsible for */
  @IsOptional()
  @Matches(/^(me|\d{1,9})$/, { message: 'Неверный ответственный' })
  responsible: string;
}
