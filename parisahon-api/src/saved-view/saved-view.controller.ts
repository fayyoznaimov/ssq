import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { Request } from 'express';
import { AuthUser } from '../auth/auth.guard';
import { SavedViewService } from './saved-view.service';
import { CreateSavedViewDto, SavedViewQueryDto, UpdateSavedViewDto } from './dto/saved-view.dto';

const userOf = (request: Request): number => (request['user'] as AuthUser).sub;

/**
 * «Мои фильтры» of the lists: every staff user keeps their own filter sets per list (`page`); nobody sees or
 * changes another's (404). See SavedViewService.
 */
@Controller('saved-views')
export class SavedViewController {
  constructor(private views: SavedViewService) {}

  /** The user's sets of a list (?page=deals), by name. */
  @Get()
  async list(@Query() query: SavedViewQueryDto, @Req() request: Request) {
    return this.views.list(userOf(request), query.page);
  }

  /** A new set: the list, its name, the page's filter state, optionally «по умолчанию». */
  @Post()
  async create(@Body() data: CreateSavedViewDto, @Req() request: Request) {
    return this.views.create(userOf(request), data);
  }

  /** Rename, new filters, «по умолчанию» on or off. */
  @Patch(':id')
  async update(@Param('id', ParseIntPipe) id: number, @Body() data: UpdateSavedViewDto, @Req() request: Request) {
    return this.views.update(id, userOf(request), data);
  }

  @Delete(':id')
  async remove(@Param('id', ParseIntPipe) id: number, @Req() request: Request): Promise<void> {
    return this.views.remove(id, userOf(request));
  }
}
