import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { TIME } from '../helper/time-column';
import { User } from '../user/user.entity';
import { Email } from './email.entity';

/**
 * A folder of the user's own in Mail («Мои папки»): letters put into it stay where they are too (a label).
 * It is kept in the CRM, not on the mail server: only its owner sees it.
 */
@Entity('mail_folder')
export class MailFolder {
  @PrimaryGeneratedColumn()
  id: number;

  @Index('IDX_mail_folder_user')
  @Column({ type: 'integer' })
  user_id: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @CreateDateColumn({ type: TIME })
  created_at: Date;
}

/** A letter in a folder of the user's own. */
@Entity('mail_folder_letter')
export class MailFolderLetter {
  @PrimaryColumn({ type: 'integer' })
  folder_id: number;

  @Index('IDX_mail_folder_letter_email')
  @PrimaryColumn({ type: 'integer' })
  email_id: number;

  @ManyToOne(() => MailFolder, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'folder_id' })
  folder: MailFolder;

  @ManyToOne(() => Email, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'email_id' })
  email: Email;
}
