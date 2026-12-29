import { suites } from './e2e/yapi.ts';

// Kare hızı ölçümü tek başına çalışır, başka testler ve iz kaydı sonucu bozar.
export default suites([{ name: 'olcek', port: 4400, speed: 40, server: 'e2e/olcek-sunucu.ts', trace: 'off' }]);
