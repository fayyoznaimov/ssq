import { Body, Controller, Get, Post, Query, Req } from '@nestjs/common';
import { BulkClientDto } from '../company/dto/bulk.client.dto';
import { Request } from 'express';
import { ContactService } from './contact.service';
import { PaginationResponseDto } from '../helper/dto/pagination.dto';
import { ContactDto } from './dto/contact.dto';
import { SearchContactDto } from './dto/search.contact.dto';

@Controller('contacts')
export class ContactController {
  constructor(private contactService: ContactService) { }

  /** Contacts and companies within the user's view rights (the scope was not applied to the list). */
  @Get()
  async fetchAll(
    @Query() query: SearchContactDto,
    @Req() request: Request,
  ): Promise<PaginationResponseDto<ContactDto[]>> {
    return this.contactService.fetchAll(query, request['user']);
  }

  /** The numbers on the quick filters of «Контакты» (all, mine, without a company, without deals, without a contact). */
  @Get('counters')
  async counters(@Req() request: Request): Promise<Record<string, number>> {
    return this.contactService.counters(request['user']);
  }

  /** «Назначить менеджера» on the ticked contacts (BulkClientDto); those the user may not change are in `failed`. */
  @Post('bulk')
  async bulk(@Body() data: BulkClientDto, @Req() request: Request): Promise<Record<string, any>> {
    return this.contactService.bulk(data, request['user']);
  }
}
