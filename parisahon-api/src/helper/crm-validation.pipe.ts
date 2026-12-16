import { ArgumentMetadata, Logger, ValidationPipe } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';

/**
 * What the API does with the fields of a request its DTO does not declare (VALIDATION_WHITELIST):
 *  - off — nothing, they reach the services (how it always was);
 *  - log — the same, and each undeclared field is written to the log once per DTO («Whitelist: CreateDealDto
 *          sends undeclared users[].foo»), so the DTOs can be completed before the fields are dropped (default);
 *  - on  — they are dropped (ValidationPipe `whitelist`): a service sees only what its DTO validated.
 * `on` is the goal (no unchecked data reaches the database); `log` shows, on real traffic, which DTO would
 * lose something the CRM needs. Bad values are refused in every mode, as before.
 */
export type WhitelistMode = 'off' | 'log' | 'on';

export function whitelistMode(): WhitelistMode {
  const mode = String(process.env.VALIDATION_WHITELIST ?? 'log').trim().toLowerCase();
  return mode === 'on' || mode === 'off' ? mode : 'log';
}

const MAX_REPORTED = 500;

export class CrmValidationPipe extends ValidationPipe {
  private readonly whitelistLog = new Logger('Whitelist');
  private readonly reported = new Set<string>();

  constructor(private readonly mode: WhitelistMode = whitelistMode()) {
    super({ transform: true, whitelist: mode === 'on' });
  }

  async transform(value: any, metadata: ArgumentMetadata) {
    if (this.mode === 'log') {
      // never in the way of the request: a report that fails is no report
      await this.reportUndeclared(value, metadata).catch(() => undefined);
    }
    return super.transform(value, metadata);
  }

  private async reportUndeclared(value: any, metadata: ArgumentMetadata): Promise<void> {
    const { metatype } = metadata;
    if (!metatype || value === null || typeof value !== 'object' || Array.isArray(value)) return;
    if (!this.toValidate(metadata) || this.reported.size >= MAX_REPORTED) return;
    const instance = plainToInstance(metatype, value);
    if (instance === null || typeof instance !== 'object') return;
    const errors = await validate(instance as object, { whitelist: true, forbidNonWhitelisted: true });
    const paths: string[] = [];
    collectUndeclared(errors, '', paths);
    for (const path of paths) {
      const key = `${metatype.name}:${metadata.type}:${path}`;
      if (this.reported.has(key) || this.reported.size >= MAX_REPORTED) continue;
      this.reported.add(key);
      this.whitelistLog.warn(`${metatype.name} (${metadata.type}) gets undeclared «${path}»: dropped when VALIDATION_WHITELIST=on`);
    }
  }
}

/** The paths of the fields class-validator calls not whitelisted («users[].foo», «fields[].value»). */
function collectUndeclared(errors: ValidationError[], prefix: string, out: string[]): void {
  for (const error of errors) {
    const isIndex = /^\d+$/.test(error.property);
    const path = isIndex ? `${prefix}[]` : prefix ? `${prefix}.${error.property}` : error.property;
    if (error.constraints?.whitelistValidation) out.push(path);
    if (error.children?.length) collectUndeclared(error.children, path, out);
  }
}
