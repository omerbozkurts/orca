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
export const notFound = (what: string) => new AppError(404, `${what} bulunamadı`);
export const conflict = (message: string) => new AppError(409, message);
