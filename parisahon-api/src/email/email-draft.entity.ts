import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TIME } from '../helper/time-column';
import { User } from '../user/user.entity';

/** A file of a draft: kept in MAIL_DRAFTS_DIR/<draft id>/<id>, not in public/uploads (nobody else may open it). */
export interface DraftFile {
  id: string;
  name: string;
  size: number;
  type: string;
}

/** draft: being written; scheduled: «Отправить позже», waits for send_at; sending: being sent now; failed: see error. */
export type DraftStatus = 'draft' | 'scheduled' | 'sending' | 'failed';

/**
 * A letter not sent yet: a draft saved while it is written (the mail page, a reply, a forward), or a letter
 * set to go later («Отправить позже»). Only its author sees it. It goes when the letter is sent.
 */
@Entity('email_draft')
export class EmailDraft {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('IDX_email_draft_user')
  @Column({ type: 'integer' })
  user_id: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  /** the sender's mailbox (email_transporter); NULL: the shared mailbox / the first own one */
  @Column({ type: 'integer', nullable: true })
  transporter_id: number | null;

  @Column({ type: 'jsonb', nullable: true })
  to: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  cc: string[] | null;

  @Column({ type: 'jsonb', nullable: true })
  bcc: string[] | null;

  @Column({ type: 'text', default: '' })
  subject: string;

  @Column({ type: 'text', default: '' })
  body: string;

  /** no foreign keys: a draft outlives a deal or a letter that goes, the send checks them again */
  @Column({ type: 'integer', nullable: true })
  deal_id: number | null;

  @Column({ type: 'integer', nullable: true })
  reply_to_email_id: number | null;

  @Column({ type: 'integer', nullable: true })
  forward_of_email_id: number | null;

  /** the files of the forwarded letter that go with it; NULL: all of them */
  @Column({ type: 'jsonb', nullable: true })
  forward_file_ids: number[] | null;

  @Column({ type: 'boolean', default: true })
  with_signature: boolean;

  @Column({ type: 'boolean', default: true })
  quote: boolean;

  @Column({ type: 'jsonb', nullable: true })
  files: DraftFile[] | null;

  @Column({ type: TIME, nullable: true })
  send_at: Date | null;

  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status: DraftStatus;

  /** «Напомнить, если не ответят» in so many days after it is sent (MAIL-U1) */
  @Column({ type: 'smallint', nullable: true })
  remind_days: number | null;

  /** why a scheduled letter was not sent */
  @Column({ type: 'text', nullable: true })
  error: string | null;

  @CreateDateColumn({ type: TIME })
  created_at: Date;

  @UpdateDateColumn({ type: TIME })
  updated_at: Date;
}
