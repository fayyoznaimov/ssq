import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBooleanString,
  IsInt,
  IsNumberString,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { splitAddresses, splitIds } from './send.email.dto';

const emptyToUndefined = ({ value }: { value: unknown }) => {
  if (value === '' || value === null) return undefined;
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : value;
};

/**
 * A draft as the forms save it while the letter is written (POST /emails/drafts, multipart: new files in
 * `files`). The addresses are kept as typed: they are checked when the letter is sent.
 */
export class SaveDraftDto {
  /** «Напомнить, если не ответят» in so many days (1–30) after it is sent */
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsNumberString(undefined, { message: 'Неверный срок напоминания' })
  remind_days: string;

  /** the draft saved before; none: a new one */
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsNumberString(undefined, { message: 'Неверный черновик' })
  id: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsNumberString(undefined, { message: 'Неверный ящик отправителя' })
  transporter_id: number;

  @IsOptional()
  @Transform(splitAddresses)
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(320, { each: true })
  to: string[];

  @IsOptional()
  @Transform(splitAddresses)
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(320, { each: true })
  cc: string[];

  @IsOptional()
  @Transform(splitAddresses)
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(320, { each: true })
  bcc: string[];

  @IsOptional()
  @IsString()
  @MaxLength(998, { message: 'Тема письма слишком длинная (не больше 998 символов)' })
  subject: string;

  @IsOptional()
  @IsString()
  @MaxLength(2_000_000, { message: 'Текст письма слишком длинный для черновика' })
  body: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsNumberString(undefined, { message: 'Неверная сделка' })
  deal_id: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsNumberString(undefined, { message: 'Неверное письмо для ответа' })
  reply_to_email_id: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsNumberString(undefined, { message: 'Неверное письмо для пересылки' })
  forward_of_email_id: number;

  @IsOptional()
  @Transform(splitIds)
  @IsArray()
  @IsInt({ each: true })
  forward_file_ids: number[];

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsBooleanString()
  with_signature: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsBooleanString()
  quote: string;
}

/** POST /emails/folders, PATCH /emails/folders/:id */
export class SaveFolderDto {
  @IsString({ message: 'Название папки должно быть текстом' })
  @MaxLength(80, { message: 'Название папки — не больше 80 символов' })
  name: string;
}

/** The letters put into a folder / taken out of it. */
export class FolderLettersDto {
  @Transform(splitIds)
  @IsArray({ message: 'Выберите письма' })
  @ArrayMaxSize(500, { message: 'Не больше 500 писем за раз' })
  @IsInt({ each: true, message: 'Неверный список писем' })
  ids: number[];
}
