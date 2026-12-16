import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Task } from '../task/task.entity';
import { Deal } from '../deal/deal.entity';
import { User } from '../user/user.entity';
import { NotificationGateWayModule } from '../gateway/notification.gateway.module';
import { AutoTaskService } from './auto-task.service';
import { AutopilotService } from './autopilot.service';
import { CallBackService } from './call-back.service';

/** Rules the CRM runs by itself (see AutopilotService, CallBackService) and the tasks they create. */
@Module({
  imports: [TypeOrmModule.forFeature([Task, Deal, User]), NotificationGateWayModule],
  providers: [AutoTaskService, AutopilotService, CallBackService],
  exports: [AutoTaskService, AutopilotService, CallBackService],
})
export class AutomationModule {}
