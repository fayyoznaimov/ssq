export enum ContactTypes {
  COMPANY = 'company',

  CTR_AGENT = 'ctr_agent',
}

export class ContactCompanyDto {
  id: number;

  name: string;
}

export class ContactDto {
  id: number;

  name: string;

  company?: ContactCompanyDto;

  phones: string[];

  emails: string[];

  type: ContactTypes;

  // who leads the contact (company): its «Ответственный», else the responsible of its latest deal
  agent?: { id: number; username: string } | null;

  // «Ответственный» itself (null: nobody, the column shows who leads the deals)
  responsible_id?: number | null;

  // the deals of the contact (company)
  deal_count?: number;

  // «Посл. контакт»: the latest letter / message / call with the client, its channel and direction
  last_contact_at?: Date | string | null;
  last_contact_channel?: string | null;
  last_contact_outgoing?: boolean | null;

  // «Последнее касание»: the latest event of the contact (company) or of its deals
  last_activity_at?: Date | string | null;

  created_at?: Date;
}

export class ContactRowDto {
  type: string;

  id: number;

  name: string;

  email?: string;

  phone?: string;

  company_id?: number;

  company_name?: string;

  created_by?: number;

  created_at?: Date;

  updated_by?: number;

  updated_at?: Date;
}
