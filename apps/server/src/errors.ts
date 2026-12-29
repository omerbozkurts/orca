/** Kullanıcıya gösterilebilir, HTTP durumuna çevrilen hata. */
export class AppError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const notFound = (what: string) => new AppError(404, `${what} bulunamadı`);
export const conflict = (message: string) => new AppError(409, message);
