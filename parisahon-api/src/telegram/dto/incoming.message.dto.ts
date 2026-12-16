import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsDefined,
  IsInt,
  IsISO8601,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * What parisahon-telegram-service posts to POST /telegram/incoming for every
 * message of a manager's private chat (incoming, or sent from the phone).
 */
export class IncomingChatDto {
  @IsInt()
  tg_id: number;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  first_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  last_name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  username?: string;

  // client's profile photo saved by the service in public/uploads
  @IsOptional()
  @IsString()
  @MaxLength(255)
  photo?: string | null;
}

export class IncomingFileDto {
  // a phone video often has no file name: null / '' is accepted, the CRM names it by its kind
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string | null;

  // file name inside parisahon-api/public/uploads (the service saves it there); '' for a remote file
  @IsString()
  @MaxLength(255)
  path: string;

  // true: too big to save (TG_MAX_AUTO_DOWNLOAD_MB of the service), the file stays in Telegram
  @IsOptional()
  @IsBoolean()
  remote?: boolean;

  @IsOptional()
  @IsNumber()
  size?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  mime?: string | null;

  @IsString()
  @MaxLength(32)
  type: string;

  @IsOptional()
  @IsString()
  caption?: string;
}

/**
 * A call instead of a message (Telegram: the chat's service message «звонок», WhatsApp: a call that rang out).
 * `outgoing` of the message says who called; a call nobody talked in (no duration) that the client made is
 * a missed call (messenger/messenger-call.service.ts).
 */
export class IncomingCallDto {
  // why it ended: Telegram missed | busy (declined) | hangup | disconnect, WhatsApp timeout
  @IsOptional()
  @IsString()
  @MaxLength(32)
  reason?: string | null;

  // seconds talked; null / 0 when nobody picked up
  @IsOptional()
  @IsInt()
  @Min(0)
  duration?: number | null;

  @IsOptional()
  @IsBoolean()
  video?: boolean;
}

export class IncomingMessageDto {
  // CRM user whose Telegram account received / sent the message
  @IsInt()
  agent_id: number;

  // Telegram id of that account; stored on the user when it changes
  @IsOptional()
  @IsInt()
  agent_tg_id?: number;

  @IsDefined()
  @IsObject()
  @ValidateNested()
  @Type(() => IncomingChatDto)
  chat: IncomingChatDto;

  @IsInt()
  tg_message_id: number;

  @IsOptional()
  @IsString()
  text?: string;

  // true: the manager wrote to the client (from the phone or through the CRM)
  @IsBoolean()
  outgoing: boolean;

  @IsOptional()
  @IsISO8601()
  date?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => IncomingFileDto)
  files?: IncomingFileDto[];

  @IsOptional()
  @IsObject()
  contact?: Record<string, any>;

  @IsOptional()
  @IsObject()
  location?: Record<string, any>;

  // true: the message was edited in Telegram; the recorded text is replaced (nothing new is created)
  @IsOptional()
  @IsBoolean()
  edited?: boolean;

  // the deal a message from the CRM was written from (the service echoes it when it records a late send)
  @IsOptional()
  @IsInt()
  deal_id?: number;

  // a call of the chat (the message is the chat's service message about it): recorded as NEW_TELEGRAM_CALL
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => IncomingCallDto)
  call?: IncomingCallDto;
}
