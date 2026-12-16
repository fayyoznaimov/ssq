import {
  Allow,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Length,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { CompanyRequisitesDto } from './company.requisites.dto';
import { ChildFiller } from '../../filler/filler.entity';
import { EmptyToUndefined, IsPhoneLike, Trim } from '../../helper/validators';

export class CreateCompanyFillerDto implements ChildFiller {
  @IsNumber()
  filler_id: number;

  @IsString()
  @Length(1, 255)
  value: string;
}
/**
 * A contact created together with its company. Before, `users` was typed as the User entity,
 * which has no validation decorators: an empty name, the e-mail "bad" and the phone "abc" went in.
 * Fields this class does not list still pass while `whitelist` is off (VALIDATION_WHITELIST, main.ts);
 * `fillers` is declared so that it survives `whitelist` on (`role` is not: the service sets ctr_agent).
 */
export class CompanyContactDto {
  @Trim()
  @IsString({ message: 'Имя контакта: текст' })
  @Length(2, 255, { message: 'Имя контакта: от 2 до 255 символов' })
  username: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsEmail({}, { message: 'Неверный формат почты' })
  @Length(3, 255)
  email?: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @IsPhoneLike()
  phone?: string;

  // the contact's own fields ({filler_id, value}); checked by FillerService against the definitions
  @Allow()
  fillers?: any[];

  [key: string]: any;
}

export class CreateCompanyDto extends CompanyRequisitesDto {
  @Trim()
  @IsString({ message: 'Название компании: текст' })
  @Length(3, 255, { message: 'Название компании: от 3 до 255 символов' })
  name: string;

  @IsBoolean()
  is_old: boolean;

  // "" from the form: no e-mail (it failed @IsEmail)
  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @IsEmail({}, { message: 'Неверный формат почты' })
  @Length(3, 255)
  email: string;

  @EmptyToUndefined()
  @IsOptional()
  @IsString()
  @IsPhoneLike()
  @Length(3, 255)
  phone: string;

  @ValidateNested({ each: true })
  @Type(() => CreateCompanyFillerDto)
  @IsArray()
  fillers: CreateCompanyFillerDto[];

  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => CompanyContactDto)
  @IsArray()
  users: CompanyContactDto[];

  // «Ответственный»: a live employee; not sent — the author (an employee), null — nobody
  @IsOptional()
  @ValidateIf((o) => o.responsible_id !== null)
  @IsInt()
  responsible_id?: number | null;
}
