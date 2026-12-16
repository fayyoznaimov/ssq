import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { TIME } from '../helper/time-column';
import { User } from '../user/user.entity';

/**
 * «Мои фильтры»: a named set of the filters of a list, saved by an employee for themselves (migration
 * 1795950000000-saved-views). page: the list (`deals`, `companies`, `contacts`, `tasks`); payload: the filter state
 * exactly as the list's page gave it (the API does not read it); is_default: the set the page applies when it is
 * opened without filters in the address, at most one per employee and list (IDX_saved_view_default, partial unique).
 * A name is unique per employee and list (IDX_saved_view_user_page_name, which also serves the foreign key).
 * Only its owner sees or changes a set; it goes with the employee (ON DELETE CASCADE).
 */
@Entity('saved_view')
@Index('IDX_saved_view_user_page_name', { synchronize: false })
@Index('IDX_saved_view_default', { synchronize: false })
export class SavedView {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ type: 'integer' })
  user_id: number;

  @ManyToOne(() => User, { nullable: false, onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user: User;

  @Column({ type: 'varchar', length: 40 })
  page: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  @Column({ type: 'jsonb' })
  payload: Record<string, unknown>;

  @Column({ type: 'boolean', default: false })
  is_default: boolean;

  @CreateDateColumn({ type: TIME })
  created_at: Date;
}
