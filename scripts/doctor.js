import 'dotenv/config';
import { pathToFileURL } from 'node:url';
import { formatReport, runDoctor } from '../src/utils/doctor.js';

export async function main() {
  const result = await runDoctor();
  console.log(formatReport(result));
  process.exitCode = result.exitCode;
  return result;
}

const isCli = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isCli) {
  try {
    await main();
  } catch {
    console.error('Doctor çalıştırılamadı.');
    process.exitCode = 1;
  }
}
