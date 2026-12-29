import { tx } from '@orca/shared';

/** Kullanıcıya gösterilebilir, HTTP durumuna çevrilen hata. */
export class AppError extends Error {
  readonly status: number;
  /** Arayüzün hataya uygun düğmeyi göstermesi içindir. */
  readonly code: 'login' | undefined;
  constructor(status: number, message: string, code?: 'login') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const THINGS = {
  Proje: 'Project', Ajan: 'Agent', İş: 'Run', 'Onay isteği': 'Approval request', Bağlantı: 'Connection', Dosya: 'File', 'Dosya veya klasör': 'File or folder',
  Departman: 'Department', Yönetici: 'Manager', Rol: 'Role', Şablon: 'Template', 'Bağlam ögesi': 'Context item',
};
export const notFound = (what: keyof typeof THINGS) => new AppError(404, tx(`${what} bulunamadı`, `${THINGS[what]} not found`));
export const conflict = (message: string) => new AppError(409, message);
