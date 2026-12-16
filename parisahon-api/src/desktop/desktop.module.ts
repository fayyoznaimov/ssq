import { Module } from '@nestjs/common';
import { DesktopService } from './desktop.service';
import { DesktopController } from './desktop.controller';
import { HelperModule } from 'src/helper/helper.module';
import { AnalyticsModule } from 'src/analytics/analytics.module';

@Module({
  providers: [DesktopService],
  controllers: [DesktopController],
  imports: [HelperModule, AnalyticsModule],
})
export class DesktopModule {}
