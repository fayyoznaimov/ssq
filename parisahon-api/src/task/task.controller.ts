import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  HttpException,
  BadRequestException,
} from '@nestjs/common';
import { RecordAccess } from '../auth/access';
import { TaskService } from './task.service';
import { AuthGuard } from '../auth/auth.guard';
import { CreateTaskDto, UpdateTaskDto } from './dto/create.task.dto';
import { Request } from 'express';
import { instanceToPlain } from 'class-transformer';
import { CloseTaskDto } from './dto/close.task.dto';
import { EventsService } from '../events/events.service';
import SearchTaskDto from './dto/search.task.dto';
import { BulkTaskDto } from './dto/bulk.task.dto';

@UseGuards(AuthGuard)
@Controller('tasks')
export class TaskController {
  constructor(
    private taskService: TaskService,
    private eventService: EventsService,
  ) { }

  // tasks carry their deal, company and contact: only the tasks of records the user may see (task-access.ts)
  @Get()
  async fetchAll(
    @Query() query: SearchTaskDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return instanceToPlain(await this.taskService.fetchAll(query, request['user']));
  }

  /** The counters of the task pages: open, overdue and by day of the board, with the filters of the list. */
  @Get('counters')
  async counters(@Query() query: SearchTaskDto, @Req() request: Request): Promise<Record<string, number>> {
    return this.taskService.counters(query, request['user']);
  }

  /**
   * One action on the ticked tasks (BulkTaskDto): each task is checked and written as PATCH /tasks/:id
   * or /close would do it; a task that fails does not stop the others and is named in `failed`.
   */
  @Post('bulk')
  async bulk(@Body() data: BulkTaskDto, @Req() request: Request): Promise<Record<string, any>> {
    const user = request['user'];
    const ids = [...new Set(data.ids.map(Number))];
    if (data.action === 'move' && !data.day) throw new BadRequestException('Не указан день');
    if (data.action === 'assign' && !data.agent_id) throw new BadRequestException('Не указан ответственный');
    let done = 0;
    const failed: { id: number; message: string }[] = [];
    for (const id of ids) {
      try {
        await this.taskService.assertMayChange(id, user);
        if (data.action === 'close') {
          await this.taskService.close(id, { result: data.result || 'Выполнено' }, request);
        } else {
          const task = await this.taskService.getById(id);
          if (task.closed_at) throw new BadRequestException('Задача уже выполнена');
          const change =
            data.action === 'move'
              ? { ...this.taskService.movedTimes(task, data.day!), allow_duplicate: true }
              : { assign_to: { target: 'agent', id: Number(data.agent_id) } as any };
          const saved = await this.taskService.update(id, change as UpdateTaskDto, user);
          await this.eventService.updateTaskEvent(saved, user?.sub);
        }
        done += 1;
      } catch (e) {
        failed.push({ id, message: bulkFailure(e) });
      }
    }
    return { done, failed };
  }

  @Get(':id')
  async fetchById(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return instanceToPlain(await this.taskService.getVisibleById(id, request['user']));
  }

  @Post()
  async create(
    @Body() data: CreateTaskDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return instanceToPlain(
      await this.taskService.create(request['user']?.sub, data, request['user']),
    );
  }

  // only what is sent changes (a drag in the calendar sends the times only)
  @Patch(':id')
  @RecordAccess('task', 'update')
  async update(
    @Body() data: UpdateTaskDto,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    // a task the user does not see is "not found" (the guard checks the right to change it)
    await this.taskService.getVisibleById(id, request['user']);
    const savedTask = await this.taskService.update(id, data, request['user']);

    // the change is a new history entry with its author (the creation entry stays as it was)
    return this.eventService.updateTaskEvent(savedTask, request['user']?.sub);
  }

  @Patch(':id/close')
  @RecordAccess('task', 'update')
  async close(
    @Body() data: CloseTaskDto,
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    await this.taskService.getVisibleById(id, request['user']);
    return this.taskService.close(id, data, request);
  }

  @Delete(':id')
  @RecordAccess('task', 'delete')
  async delete(@Param('id', ParseIntPipe) id: number, @Req() request: Request): Promise<void> {
    await this.taskService.getVisibleById(id, request['user']);
    return this.taskService.delete(id);
  }
}

/**
 * Why POST /tasks/bulk skipped a task, in Russian (the list and the board show it as it is): the message of the
 * check when it is Russian (TASK_IN_PAST, «Задача уже выполнена»), otherwise by the status — the access checks
 * answer in English («No right to change this task»).
 */
function bulkFailure(e: unknown): string {
  if (!(e instanceof HttpException)) return 'Не получилось изменить задачу';
  const raw = (e.getResponse() as any)?.message ?? e.message;
  const text = (Array.isArray(raw) ? raw : [raw]).map(String).join('; ');
  if (/[А-Яа-яЁё]/.test(text)) return text;
  if (e.getStatus() === 403) return 'Нет прав менять эту задачу';
  if (e.getStatus() === 404) return 'Задача не найдена или недоступна';
  return 'Не получилось изменить задачу';
}
