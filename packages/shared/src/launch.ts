import { z } from 'zod';
import { Checks } from './quality.ts';

/** Projeyi başlatan komut. Boşsa Orca projedeki sayfayı kendisi yayınlar. */
export const LaunchBody = z.strictObject({ command: Checks.shape.setup });

export interface LaunchState {
  running: boolean;
  /** Kullanıcının onayladığı komut. */
  saved: string | null;
  detected: string;
  /** Komut gerekmez, index.html doğrudan yayınlanır. */
  page: boolean;
  /** Paketler kurulu değilse komuttan önce çalışır. */
  setup: string;
  /** Çalışan projenin yazdığı yerel adres. */
  url: string | null;
  /** Kendiliğinden kapandıysa çıkış kodu. */
  exitCode: number | null;
  output: string;
}
