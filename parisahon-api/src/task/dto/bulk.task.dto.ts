import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Matches } from 'class-validator';
import { Trim } from '../../helper/validators';

/**
 * POST /tasks/bulk: one action on the ticked tasks of the list.
 *  - close: done with one result for all (`result`, «Выполнено» when empty);
 *  - move: to the day `day` (YYYY-MM-DD), each keeps its time of day and its length (today at a time already
 *    gone: from now, TaskService.movedTimes);
 *  - assign: to the employee `agent_id`.
 */
export class BulkTaskDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @IsInt({ each: true })
  ids: number[];

  @IsIn(['close', 'move', 'assign'])
  action: 'close' | 'move' | 'assign';

  @IsOptional()
  @Trim()
  @IsString()
  @Length(0, 2000)
  result?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  day?: string;

  @IsOptional()
  @IsInt()
  agent_id?: number;
}
