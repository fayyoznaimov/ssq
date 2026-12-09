import { existsSync } from 'fs';
import { basename, join } from 'path';

/**
 * Files whose row is there but whose content is still elsewhere: the attachments of received letters
 * stay on the mail server until they are opened (MAIL-F2). Whoever reads a file of public/uploads
 * (nginx through GET /files/link-check, the API's own /uploads, the triggers that attach deal files)
 * asks `ensure(name)` first; the mail module registers the fetcher. No module import: the file module
 * does not depend on the mail one.
 */
export type RemoteFetcher = (name: string) => Promise<boolean>;

const UPLOADS_DIR = join(__dirname, '../../public/uploads');
let fetcher: RemoteFetcher | null = null;

export const RemoteFiles = {
  register(next: RemoteFetcher): void {
    fetcher = next;
  },

  /** true when the file is on disk now (it was, or it has just been fetched); never throws. */
  async ensure(path: string | null | undefined): Promise<boolean> {
    const name = basename(String(path ?? ''));
    if (!name || name === '.' || name === '..') return false;
    if (existsSync(join(UPLOADS_DIR, name))) return true;
    if (!fetcher) return false;
    try {
      return await fetcher(name);
    } catch {
      return false;
    }
  },

  /** The file name of an /uploads address («/api/v1/uploads/<name>?e=…&s=…»), or ''. */
  nameOf(uri: string): string {
    const match = /\/uploads\/([^?#]+)/.exec(uri ?? '');
    if (!match) return '';
    try {
      return basename(decodeURIComponent(match[1]));
    } catch {
      return '';
    }
  },
};
