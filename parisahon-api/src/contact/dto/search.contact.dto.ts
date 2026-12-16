import { TaskTypes } from '../../deal/dto/search.deal.dto';
import {
  IsArray,
  IsDateString,
  IsEnum,
  IsIn,
  IsNumberString,
  IsOptional,
  IsString,
  Length,
  Matches,
} from 'class-validator';
import { PaginationRequestDto } from '../../helper/dto/pagination.dto';
import { RoleEnum } from 'src/user/user.entity';

export class SearchContactDto extends PaginationRequestDto {
  @IsOptional()
  @IsString()
  @Length(1, 255)
  phone: string;

  @IsOptional()
  @IsString()
  @Length(1, 255)
  email: string;

  @IsOptional()
  @IsEnum(RoleEnum)
  role: RoleEnum;

  @IsOptional()
  @IsString()
  @Length(1, 255)
  name: string;

  // one search box: the name, the e-mail or the phone (any format)
  @IsOptional()
  @IsString()
  @Length(1, 255)
  q?: string;

  @IsOptional()
  @IsString()
  employees: string;

  @IsOptional()
  @IsDateString()
  created_after: Date;

  @IsOptional()
  @IsDateString()
  created_before: Date;

  @IsOptional()
  @IsDateString()
  updated_after: Date;

  @IsOptional()
  @IsDateString()
  updated_before: Date;

  @IsOptional()
  @IsArray()
  @IsNumberString(undefined, { each: true })
  stages: number[];

  @IsOptional()
  @IsNumberString()
  created_by: number;

  @IsOptional()
  @IsNumberString()
  updated_by: number;

  @IsOptional()
  @IsEnum(TaskTypes, { each: true })
  tasks: TaskTypes[];

  // the quick filters of «Контакты»: who leads the contact (its «Ответственный»): me, nobody or an employee id
  @IsOptional()
  @Matches(/^(me|none|[1-9][0-9]{0,8})$/, { message: 'agent must be "me", "none" or a user id' })
  agent?: string;

  // no_company=true: contacts without a company
  @IsOptional()
  @IsIn(['true', 'false'])
  no_company?: string;

  // no_deals=true: contacts (companies) without any deal
  @IsOptional()
  @IsIn(['true', 'false'])
  no_deals?: string;

  // no letter, message or call for this many days (the contact's own events)
  @IsOptional()
  @Matches(/^[1-9][0-9]{0,2}$/, { message: 'no_contact_days must be a number of days from 1 to 999' })
  no_contact_days?: string;
}
