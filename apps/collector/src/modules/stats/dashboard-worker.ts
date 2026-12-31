import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';
import { readDashboard, type DashboardJob } from './dashboard-sqlite.js';

const job = workerData as DashboardJob;
const db = new Database(job.filename, { readonly: true, fileMustExist: true });
try {
  const result = readDashboard(db, job);
  db.close();
  parentPort!.postMessage(result);
} finally {
  if (db.open) db.close();
}
