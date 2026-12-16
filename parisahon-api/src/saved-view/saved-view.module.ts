import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SavedView } from './saved-view.entity';
import { SavedViewController } from './saved-view.controller';
import { SavedViewService } from './saved-view.service';

/** «Мои фильтры»: the employees' own saved filter sets of the lists (GET/POST/PATCH/DELETE /saved-views). */
@Module({
  imports: [TypeOrmModule.forFeature([SavedView])],
  providers: [SavedViewService],
  controllers: [SavedViewController],
})
export class SavedViewModule {}
