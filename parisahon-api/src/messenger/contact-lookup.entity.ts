import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';
import { TIME } from '../helper/time-column';

/** What one messenger said about a number (null in the row: that messenger was not asked or did not answer). */
export interface TelegramFound {
  found: boolean;
  tg_id: number | null;
  username: string | null;
}

export interface WhatsAppFound {
  found: boolean;
  wa_id: string | null;
}

/**
 * «Найти фото и мессенджеры» of a contact card (POST /users/:id/messenger-lookup, ContactLookupService):
 * one row per real lookup through the messenger services (migration 1795871500000-messenger-lookup).
 *  - the cache: a number checked within MESSENGER_LOOKUP_CACHE_DAYS is answered from its latest `complete`
 *    row (both messengers answered, or had no account to ask) instead of asking Telegram / WhatsApp again;
 *  - the limits: rows of a person (`requested_by`) and of an account (`via_telegram` / `via_whatsapp`)
 *    in the last 24 hours.
 * phone: "+998901234567" (helper/phone normalizePhone); avatar: the photo file found (uploads folder);
 * note: what went wrong, in Russian. No foreign keys: a log of lookups outlives a deleted contact or person.
 */
@Entity('messenger_lookup')
@Index('IDX_messenger_lookup_phone_created', { synchronize: false })
@Index('IDX_messenger_lookup_requested_created', { synchronize: false })
export class ContactLookup {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'varchar', length: 20 })
  phone: string;

  @Column({ type: 'integer', nullable: true })
  contact_id: number | null;

  @Column({ type: 'integer', nullable: true })
  requested_by: number | null;

  @Column({ type: 'boolean', default: false })
  forced: boolean;

  @Column({ type: 'jsonb', nullable: true })
  telegram: TelegramFound | null;

  @Column({ type: 'jsonb', nullable: true })
  whatsapp: WhatsAppFound | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  avatar: string | null;

  @Column({ type: 'integer', nullable: true })
  via_telegram: number | null;

  @Column({ type: 'integer', nullable: true })
  via_whatsapp: number | null;

  @Column({ type: 'boolean', default: false })
  complete: boolean;

  @Column({ type: 'text', nullable: true })
  note: string | null;

  @CreateDateColumn({ type: TIME })
  created_at: Date;
}
