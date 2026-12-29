import { suites } from './e2e/yapi.ts';

export default suites([
  { name: 'oturum', port: 4390, speed: 40, server: 'e2e/sahte-ajan.ts' },
  { name: 'akis', port: 4391, speed: 3.5 },
  { name: 'kontrol', port: 4392, speed: 4 },
  { name: 'baglam', port: 4393, speed: 40 },
  { name: 'proje', port: 4394, speed: 40 },
  { name: 'gercek', port: 4395, speed: 40, server: 'e2e/sahte-ajan.ts' },
  { name: 'ekip', port: 4396, speed: 40, server: 'e2e/sahte-ajan.ts' },
  { name: 'organizasyon', port: 4397, speed: 40, server: 'e2e/sahte-ajan.ts' },
  { name: 'kesif', port: 4398, speed: 40, server: 'e2e/sahte-ajan.ts', empty: true },
  { name: 'olgun', port: 4399, speed: 40, server: 'e2e/sahte-ajan.ts', silence: 2000 },
  { name: 'calistir', port: 4400, speed: 40, server: 'e2e/sahte-ajan.ts' },
  { name: 'dil', port: 4401, speed: 40 },
]);
