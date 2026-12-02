import { Body, Controller, HttpCode, Param, ParseIntPipe, Post, Req } from '@nestjs/common';
import { Request } from 'express';
import { AuthUser } from '../auth/auth.guard';
import { RecordAccess } from '../auth/access';
import { ContactLookupService } from './contact-lookup.service';
import { MessengerLookupDto } from './dto/contact-lookup.dto';

/**
 * POST /users/:id/messenger-lookup — «Найти фото и мессенджеры» of a contact card: Telegram and WhatsApp
 * of the contact's phone, the username and the photo, through the caller's connected messenger (else the
 * admin's); fills the contact's empty avatar, tg_id / wa_id and the field «Telegram» (ContactLookupService).
 * Any staff user who may change the contact (RecordAccess contact update). 200 with the answer (also when a
 * messenger did not answer: `note`), 400 no / bad phone or not a contact, 409 no messenger connected for the
 * caller nor the admin, 429 the daily limit, 503 the messenger services do not answer.
 * In the messenger module (not src/user): it needs the messenger services and their sessions.
 */
@Controller('users')
export class ContactLookupController {
  constructor(private lookups: ContactLookupService) {}

  @Post(':id/messenger-lookup')
  @HttpCode(200)
  @RecordAccess('contact', 'update')
  async lookup(@Req() request: Request, @Param('id', ParseIntPipe) id: number, @Body() body: MessengerLookupDto) {
    return this.lookups.lookup(request['user'] as AuthUser, id, body ?? {});
  }
}
