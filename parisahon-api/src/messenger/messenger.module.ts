import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../user/user.entity';
import { UserFiller } from '../user/user.filler.entity';
import { Filler } from '../filler/filler.entity';
import { Deal } from '../deal/deal.entity';
import { Event } from '../events/event.entity';
import { DealModule } from '../deal/deal.module';
import { AutomationModule } from '../automation/automation.module';
import { MessengerLookupService } from './messenger-lookup.service';
import { ClientDealsService } from './client-deals.service';
import { MessengerFilterService } from './messenger-filter.service';
import { MessengerHealthService } from './messenger-health.service';
import { MessengerController } from './messenger.controller';
import { ContactLookup } from './contact-lookup.entity';
import { ContactLookupService } from './contact-lookup.service';
import { ContactLookupController } from './contact-lookup.controller';
import { MessengerCallService } from './messenger-call.service';

/**
 * What Telegram and WhatsApp share: the client's deal for a message, the calls of the chats (a missed one
 * gives «Авто: перезвонить»), finding the client in the other messenger, which chats are not for the CRM
 * («Не клиент», colleagues), whether the sessions work, and «Найти фото и мессенджеры» of a contact card
 * (POST /users/:id/messenger-lookup).
 */
@Module({
  imports: [TypeOrmModule.forFeature([User, UserFiller, Filler, Deal, Event, ContactLookup]), DealModule, AutomationModule],
  providers: [MessengerLookupService, ClientDealsService, MessengerFilterService, MessengerHealthService, ContactLookupService, MessengerCallService],
  controllers: [MessengerController, ContactLookupController],
  exports: [MessengerLookupService, ClientDealsService, MessengerFilterService, MessengerHealthService, MessengerCallService],
})
export class MessengerModule {}
