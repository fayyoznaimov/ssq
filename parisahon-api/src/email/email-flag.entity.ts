import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { TIME } from '../helper/time-column';
import { User } from '../user/user.entity';
import { Email } from './email.entity';

/**
 * «Отмечено флажком»: one staff member's mark on a letter (to come back to it), like «Прочитано» (email_read).
 * Kept in the CRM: the shared mailbox is everybody's, a flag on the mail server would be everybody's too.
 * Migration 1795910000000-mail-ui.
 */
@Index('IDX_email_flag_user', { synchronize: false })
@Entity('email_flag')
export class EmailFlag {
  @PrimaryColumn({ type: 'integer' })
  email_id: number;

  @PrimaryColumn({ type: 'integer' })
  user_id: number;

  @ManyToOne(() => Email, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'email_id' })
  email: Email;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: TIME, default: () => 'now()' })
  flagged_at: Date;
}
