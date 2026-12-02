import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * POST /users/:id/messenger-lookup — «Найти фото и мессенджеры» of a contact. Empty body: the contact's phone.
 * `phone`: another number of the contact (e.g. the field «Телефон 2»; it must be one of the contact's numbers).
 * `force`: ask again even when the number was looked up within MESSENGER_LOOKUP_CACHE_DAYS.
 */
export class MessengerLookupDto {
  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsBoolean()
  force?: boolean;
}
