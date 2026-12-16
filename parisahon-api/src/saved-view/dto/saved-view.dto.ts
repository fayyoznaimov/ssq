import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsObject, IsOptional, IsString, Length } from 'class-validator';
import { Trim } from '../../helper/validators';

/** The lists that keep filter sets (the `page` of a set). */
export const SAVED_VIEW_PAGES = ['deals', 'companies', 'contacts', 'tasks'];
/** Sets per employee and list. */
export const MAX_SAVED_VIEWS = 30;
/** The filter state of a set, as JSON. */
export const MAX_PAYLOAD_BYTES = 8 * 1024;

const PAGE_MESSAGE = 'Неизвестный список: фильтры сохраняются для сделок, компаний, контактов и задач';
const NAME_MESSAGE = 'Название фильтра — от 1 до 80 символов';
const PAYLOAD_MESSAGE = 'Фильтр должен быть объектом';
const DEFAULT_MESSAGE = '«По умолчанию» — да или нет';

/** The filter state as it came: without @Type, class-transformer would rebuild the object (its own copy). */
const Raw = () => Transform(({ obj, key }) => obj[key]);

/** GET /saved-views?page=deals */
export class SavedViewQueryDto {
  @IsIn(SAVED_VIEW_PAGES, { message: PAGE_MESSAGE })
  page: string;
}

/** POST /saved-views */
export class CreateSavedViewDto {
  @IsIn(SAVED_VIEW_PAGES, { message: PAGE_MESSAGE })
  page: string;

  @Trim()
  @IsString({ message: NAME_MESSAGE })
  @Length(1, 80, { message: NAME_MESSAGE })
  name: string;

  @Raw()
  @IsObject({ message: PAYLOAD_MESSAGE })
  payload: Record<string, unknown>;

  @IsOptional()
  @IsBoolean({ message: DEFAULT_MESSAGE })
  is_default?: boolean;
}

/** PATCH /saved-views/:id: rename, new filters, «по умолчанию» on or off (the list stays). */
export class UpdateSavedViewDto {
  @IsOptional()
  @Trim()
  @IsString({ message: NAME_MESSAGE })
  @Length(1, 80, { message: NAME_MESSAGE })
  name?: string;

  @IsOptional()
  @Raw()
  @IsObject({ message: PAYLOAD_MESSAGE })
  payload?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean({ message: DEFAULT_MESSAGE })
  is_default?: boolean;
}
