import { query } from '../config/mysql.js';
import WalkinAppointment from '../models/walkinAppointmentModel.js';
import { invalidateTableColumns } from '../models/mysql/BaseModel.js';

export const walkinRatingSchemaRepository = { query };
let ready;
export function ensureWalkinRatingSchema() {
  if (!ready) ready = (async () => {
    for (const field of ['doctorRating', 'clinicRating']) {
      const [columns] = await walkinRatingSchemaRepository.query(`SHOW COLUMNS FROM \`walkin_appointments\` LIKE '${field}'`);
      if (!columns.length) {
        try { await walkinRatingSchemaRepository.query(`ALTER TABLE \`walkin_appointments\` ADD COLUMN \`${field}\` JSON NULL`); }
        catch (error) { if (error.code !== 'ER_DUP_FIELDNAME') throw error; }
        invalidateTableColumns('walkin_appointments');
      }
    }
  })().catch(error => { ready = undefined; throw error; });
  return ready;
}

export async function walkinRatingRows(filter = {}) {
  await ensureWalkinRatingSchema();
  const rows = await WalkinAppointment.find(filter).lean();
  return rows.map(row => ({ ...row, patient: row.patient_id, counselor: row.doctor_id }));
}
