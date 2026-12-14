import {
  HttpCode,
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
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { EmailService } from './email.service';
import { PaginationResponseDto } from '../helper/dto/pagination.dto';
import { Email } from './email.entity';
import { CreateTransporterDto } from './dto/create.transporter.dto';
import { instanceToPlain } from 'class-transformer';
import { Request } from 'express';
import { UpdateTransporterDto } from './dto/update.transporter.dto';
import { AuthGuard } from '../auth/auth.guard';
import { SendEmailDto } from './dto/send.email.dto';
import { SearchEmailDto } from './dto/search.email.dto';
import { FilesInterceptor } from '@nestjs/platform-express';
import { FileService } from '../file/file.service';
import { CreateTemplateDto } from './dto/create.template.dto';
import { CreateSignDto, UserWithSign } from './dto/create.sign.dto';
import { HelperService } from '../helper/helper.service';
import { EmailTo } from './email_to.entity';
import { FetchEmailToDto } from './dto/fetch.email.to.dto';
import { MailAccessGuard } from './mail-access.guard';
import { MailAssistService } from './mail-assist.service';
import { AssistEmailDto } from './dto/assist.email.dto';
import { CreateDealsFromLettersDto, LinkLetterContactsDto, LinkLetterDto, MarkReadDto } from './dto/create.deals.dto';
import { FolderLettersDto, SaveDraftDto, SaveFolderDto } from './dto/save.draft.dto';
import { FlagLettersDto, RemindDto, ResponsibleDto } from './dto/mail-marks.dto';
import { MailMarksService } from './mail-marks.service';

@UseGuards(AuthGuard, MailAccessGuard)
@Controller('emails')
export class EmailController {
  constructor(
    private mailAssist: MailAssistService,
    private emailService: EmailService,
    private helperService: HelperService,
    private marks: MailMarksService,
  ) { }

  /** The numbers beside the folders: unread in «Входящие» and «Спам», flagged, «Назначенные мне». */
  @Get('counters')
  async counters(@Req() request: Request) {
    return this.marks.counters(await this.helperService.extractUserFromRequest(request));
  }

  /** The staff a letter can be given to («Ответственный»). */
  @Get('staff')
  async staff() {
    return this.marks.staff();
  }

  /** «Отметить все прочитанными»: the unread letters of the list (the same filters as GET /emails). */
  @Patch('read-all')
  async readAll(@Query() query: SearchEmailDto, @Req() request: Request) {
    return this.marks.readAll(query, await this.helperService.extractUserFromRequest(request));
  }

  /** «Отметить флажком» / «Снять флажок» (the user's own mark). */
  @Patch('flag')
  async flag(@Body() data: FlagLettersDto, @Req() request: Request) {
    return this.marks.flag(data.ids, data.flagged, await this.helperService.extractUserFromRequest(request));
  }

  /** «Ответственный» of the letters (null: nobody). */
  @Patch('responsible')
  async responsible(@Body() data: ResponsibleDto, @Req() request: Request) {
    return this.marks.setResponsible(data.ids, data.user_id ?? null, await this.helperService.extractUserFromRequest(request));
  }

  /** «Напомнить, если не ответят» on a letter we sent (days: null — not to remind). */
  @Patch(':id/remind')
  async remind(@Param('id', ParseIntPipe) id: number, @Body() data: RemindDto, @Req() request: Request) {
    return this.marks.remind(id, data.days ?? null, await this.helperService.extractUserFromRequest(request));
  }

  /** «Отменить отправку»: the letter set to go is a draft again. */
  @Post('drafts/:id/cancel')
  async cancelScheduled(@Param('id', ParseIntPipe) id: number, @Req() request: Request) {
    return this.emailService.cancelScheduled(id, await this.helperService.extractUserFromRequest(request));
  }

  @Get('sync')
  async synchronize(
    @Query() query: SearchEmailDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return instanceToPlain(
      this.emailService.syncEmailsFromAllMailBoxes(query, request),
    );
  }
  /** How the copying of the mailboxes went: the last successful run, failing mailboxes and letters. */
  @Get('sync-status')
  syncStatus(): Record<string, any> {
    return this.emailService.syncStatus();
  }

  /** Writing assistant: check spelling and meaning, rewrite, translate, draft or reply (suggestions only). */
  @Post('assist')
  @HttpCode(200)
  async assist(@Body() data: AssistEmailDto, @Req() request: Request) {
    return this.mailAssist.assist(request['user'], data.action, data);
  }


  @Get()
  async fetchAll(
    @Query() query: SearchEmailDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    const user = await this.helperService.extractUserFromRequest(request);
    return instanceToPlain(this.emailService.fetchLocalEmails(query, user, request['user']));
  }

  /** The user's own sender mailboxes; ?all=true: the admin sees everybody's, with the owner. */
  @Get('transporters')
  async fetchTransporters(
    @Req() request: Request,
    @Query('all') all?: string,
  ): Promise<Record<string, any>> {
    return instanceToPlain(this.emailService.fetchTransporters(request, all === 'true'));
  }

  @Get('templates')
  async fetchEmailTemplates(
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return instanceToPlain(this.emailService.fetchEmailTemplates(request));
  }

  @Get('signs')
  async fetchUsersWithSigns(): Promise<UserWithSign[]> {
    return this.emailService.fetchUsersWithSigns();
  }

  /** Recipients of all letters (the filter «Почты агентов»): admin and manager only, an empty list for others. */
  @Get('agents-email')
  async fetchEmailTo(
    @Query() query: FetchEmailToDto,
    @Req() request: Request,
  ): Promise<PaginationResponseDto<EmailTo[]>> {
    return this.emailService.fetchEmailTo(
      query,
      await this.helperService.extractUserFromRequest(request),
    );
  }

  @Patch('signs')
  async upsertUserSigns(
    @Body() data: CreateSignDto,
    @Req() request: Request,
  ): Promise<UserWithSign> {
    return this.emailService.upsertUserSign(data, request);
  }

  // Remove this
  @Get('mailboxes')
  async fetchMailboxes(): Promise<Record<string, any>> {
    return this.emailService.getEmailFolders();
  }

  @Get('transporters/:id')
  async fetchTransportersById(
    @Req() request: Request,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<Record<string, any>> {
    return instanceToPlain(this.emailService.fetchTransporterById(id, request));
  }

  /** Logs in with the saved password now: is the mailbox connected (the mailbox page shows it). */
  @Get('transporters/:id/check')
  async checkTransporter(
    @Req() request: Request,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<Record<string, any>> {
    return this.emailService.checkTransporter(id, request);
  }

  @Get('templates/:id')
  async fetchTemplatesById(
    @Req() request: Request,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<Record<string, any>> {
    return instanceToPlain(
      this.emailService.fetchEmailTemplateById(id, request),
    );
  }

  @Get('signs/:user_id')
  async fetchSignByUserId(
    @Param('user_id', ParseIntPipe) user_id: number,
  ): Promise<UserWithSign> {
    return this.emailService.fetchSignByUserId(user_id);
  }

  @Post('transporters')
  async createTransporter(
    @Req() request: Request,
    @Body() data: CreateTransporterDto,
  ): Promise<Record<string, any>> {
    return instanceToPlain(this.emailService.createTransporter(data, request));
  }

  /** «доб.сделку»: a deal with the client of the letters (found or made), the letters in its history. */
  @Post('deals')
  async createDealsFromLetters(
    @Body() data: CreateDealsFromLettersDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return this.emailService.createDealsFromLetters(
      data,
      await this.helperService.extractUserFromRequest(request),
      request['user'],
    );
  }

  /** «доб.контакты»: contacts made from letters; their stored letters point to them. */
  @Post('contacts')
  @HttpCode(200)
  async linkLetterContacts(@Body() data: LinkLetterContactsDto): Promise<{ letters: number; history: number }> {
    return this.emailService.linkLetterContacts(data.user_ids);
  }

  @Post('templates')
  async createTemplate(
    @Req() request: Request,
    @Body() data: CreateTemplateDto,
  ): Promise<Record<string, any>> {
    return instanceToPlain(
      this.emailService.createEmailTemplate(data, request),
    );
  }

  /** «Прочитано» for the user: the letters chosen in Mail, a letter opened in a deal. */
  @Patch('read')
  async markRead(
    @Body() data: MarkReadDto,
    @Req() request: Request,
  ): Promise<{ read: number }> {
    return this.emailService.markRead(
      data.ids,
      await this.helperService.extractUserFromRequest(request),
    );
  }

  /** «Черновики»: the user's drafts and the letters set to go later. */
  @Get('drafts')
  async listDrafts(@Req() request: Request) {
    return this.emailService.listDrafts(await this.helperService.extractUserFromRequest(request));
  }

  @Get('drafts/:id')
  async getDraft(@Param('id', ParseIntPipe) id: number, @Req() request: Request) {
    return this.emailService.getDraft(id, await this.helperService.extractUserFromRequest(request));
  }

  /** «Мои папки»: the user's folders with the number of letters. */
  @Get('folders')
  async listFolders(@Req() request: Request) {
    return this.emailService.listFolders(await this.helperService.extractUserFromRequest(request));
  }

  /** The conversation of the letter (oldest first); [] when it is alone. */
  @Get(':id/thread')
  async thread(@Param('id', ParseIntPipe) id: number, @Req() request: Request) {
    return this.emailService.thread(id, await this.helperService.extractUserFromRequest(request));
  }

  /** The pictures the letter shows by cid: as data: URLs ({ cid: url }). */
  @Get(':id/inline')
  async inlineImages(@Param('id', ParseIntPipe) id: number, @Req() request: Request) {
    return this.emailService.inlineImages(id, await this.helperService.extractUserFromRequest(request));
  }

  @Get(':id')
  async fetchOne(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<Email> {
    return this.emailService.fetchOneLocalEmail(
      id,
      await this.helperService.extractUserFromRequest(request),
      request['user'],
    );
  }

  /** «В архив»: out of «Входящие» / «Отправленные» (and into the Archive folder of the mail server). */
  @Patch(':id/archive')
  async archive(@Param('id', ParseIntPipe) id: number, @Req() request: Request): Promise<void> {
    return this.emailService.setArchived(id, await this.helperService.extractUserFromRequest(request), true);
  }

  /** «Вернуть из архива» */
  @Patch(':id/unarchive')
  async unarchive(@Param('id', ParseIntPipe) id: number, @Req() request: Request): Promise<void> {
    return this.emailService.setArchived(id, await this.helperService.extractUserFromRequest(request), false);
  }

  /** Saves a draft (new files in `files` are added to its saved ones); a new draft without `id`. */
  @Post('drafts')
  @HttpCode(200)
  @UseInterceptors(FilesInterceptor('files', 20, FileService.getMemoryUploadOptions()))
  async saveDraft(
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Body() data: SaveDraftDto,
    @Req() request: Request,
  ) {
    return this.emailService.saveDraft(await this.helperService.extractUserFromRequest(request), data, files ?? []);
  }

  @Delete('drafts/:id/files/:fileId')
  async removeDraftFile(
    @Param('id', ParseIntPipe) id: number,
    @Param('fileId') fileId: string,
    @Req() request: Request,
  ) {
    return this.emailService.removeDraftFile(id, fileId, await this.helperService.extractUserFromRequest(request));
  }

  /** Deletes a draft, or cancels a letter set to go later. */
  @Delete('drafts/:id')
  async removeDraft(@Param('id', ParseIntPipe) id: number, @Req() request: Request): Promise<void> {
    return this.emailService.removeDraft(id, await this.helperService.extractUserFromRequest(request));
  }

  @Post('folders')
  async createFolder(@Body() data: SaveFolderDto, @Req() request: Request) {
    return this.emailService.createFolder(await this.helperService.extractUserFromRequest(request), data.name);
  }

  @Patch('folders/:id')
  async renameFolder(@Param('id', ParseIntPipe) id: number, @Body() data: SaveFolderDto, @Req() request: Request) {
    return this.emailService.renameFolder(id, await this.helperService.extractUserFromRequest(request), data.name);
  }

  /** The folder goes; its letters stay. */
  @Delete('folders/:id')
  async removeFolder(@Param('id', ParseIntPipe) id: number, @Req() request: Request): Promise<void> {
    return this.emailService.removeFolder(id, await this.helperService.extractUserFromRequest(request));
  }

  /** Puts letters into the folder. */
  @Post('folders/:id/letters')
  @HttpCode(200)
  async addToFolder(@Param('id', ParseIntPipe) id: number, @Body() data: FolderLettersDto, @Req() request: Request) {
    return this.emailService.addToFolder(id, await this.helperService.extractUserFromRequest(request), data.ids);
  }

  /** Takes letters out of the folder. */
  @Post('folders/:id/letters/remove')
  @HttpCode(200)
  async removeFromFolder(@Param('id', ParseIntPipe) id: number, @Body() data: FolderLettersDto, @Req() request: Request) {
    return this.emailService.removeFromFolder(id, await this.helperService.extractUserFromRequest(request), data.ids);
  }

  @Patch(':id/mark-as-spam')
  async markAsSpam(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    return this.emailService.markAsSpam(
      id,
      await this.helperService.extractUserFromRequest(request),
    );
  }

  /** «Не спам»: back to the inbox. */
  @Patch(':id/not-spam')
  async markAsNotSpam(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    return this.emailService.markAsNotSpam(
      id,
      await this.helperService.extractUserFromRequest(request),
    );
  }

  /** «Восстановить» a deleted letter (it is in the Trash mailbox of the server). */
  @Patch(':id/restore')
  async restoreEmail(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    return this.emailService.restoreEmail(
      id,
      await this.helperService.extractUserFromRequest(request),
    );
  }

  /** «Привязать»: a letter of no deal into a deal and / or to a contact. */
  @Post(':id/link')
  @HttpCode(200)
  async linkLetter(
    @Param('id', ParseIntPipe) id: number,
    @Body() data: LinkLetterDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return this.emailService.linkLetter(
      id,
      data,
      await this.helperService.extractUserFromRequest(request),
      request['user'],
    );
  }

  /** Moves the letter to the Trash mailbox (it is no longer erased on the server for good). */
  @Delete(':id')
  async deleteEmail(
    @Param('id', ParseIntPipe) id: number,
    @Req() request: Request,
  ): Promise<void> {
    return this.emailService.deleteEmail(
      id,
      await this.helperService.extractUserFromRequest(request),
    );
  }

  @Post()
  @UseInterceptors(
    FilesInterceptor('files', 10, FileService.getMemoryUploadOptions()),
  )
  async sendEmail(
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Body() data: SendEmailDto,
    @Req() request: Request,
  ): Promise<Record<string, any>> {
    return this.emailService.sendFromForm(
      data,
      await this.helperService.extractUserFromRequest(request),
      files,
      request['user'],
    );
  }

  @Patch('transporters/:id')
  async updateTransporter(
    @Req() request: Request,
    @Body() data: UpdateTransporterDto,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.emailService.updateTransporter(id, data, request);
  }

  @Patch('templates/:id')
  async updateTemplate(
    @Req() request: Request,
    @Body() data: CreateTemplateDto,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.emailService.updateEmailTemplate(id, data, request);
  }

  @Delete('transporters/:id')
  async deleteTransporter(
    @Req() request: Request,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.emailService.deleteTransporter(id, request);
  }

  @Delete('templates/:id')
  async deleteTemplate(
    @Req() request: Request,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<void> {
    return this.emailService.deleteTemplate(id, request);
  }

  @Delete('signs/:user_id')
  async deleteSign(
    @Param('user_id', ParseIntPipe) user_id: number,
    @Req() request: Request,
  ): Promise<void> {
    return this.emailService.deleteUserSign(user_id, request);
  }
}
