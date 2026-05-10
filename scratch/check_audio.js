const { pool } = require('../src/config/db');
require('dotenv').config();

async function checkAudioStatus() {
  try {
    const [rows] = await pool.query(
      'SELECT id, file_name, status, python_job_id, created_at FROM project_audio ORDER BY created_at DESC LIMIT 5'
    );
    console.log('Last 5 audio files:');
    console.table(rows);
    process.exit(0);
  } catch (err) {
    console.error(err);
    process.exit(1);
  }
}

checkAudioStatus();
