const fs = require('fs');
const path = require('path');

class JSONLLogger {
  constructor(logDir = 'logs') {
    this.logDir = path.resolve(process.cwd(), logDir);
    fs.mkdirSync(this.logDir, { recursive: true });
  }

  _getLogFile() {
    const dateStr = new Date().toISOString().slice(0, 10);
    return path.join(this.logDir, `${dateStr}.jsonl`);
  }

  logEvent({
    api,
    event,
    request_id,
    workspace_id = null,
    user_id = null,
    job_id = null,
    status = 'ok',
    latency_ms = null,
    payload_meta = null,
    error = null,
  }) {
    const entry = {
      ts: new Date().toISOString().replace(/\.(\d{3})Z$/, '.$1Z'),
      request_id,
      api,
      event,
      workspace_id,
      user_id,
      job_id,
      status,
      latency_ms,
      payload_meta: payload_meta || {
        input_size_bytes: 0,
        file_count: 0,
        scene_count: 0,
        token_usage: { prompt: 0, completion: 0 },
        model: 'unknown',
      },
      error,
    };

    fs.appendFile(this._getLogFile(), JSON.stringify(entry) + '\n', (err) => {
      if (err) console.error('[logger] failed to write log entry:', err.message);
    });
  }
}

const logger = new JSONLLogger();

module.exports = { logger, JSONLLogger };
