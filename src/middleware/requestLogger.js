const crypto = require('crypto');
const { logger } = require('../utils/logger');

function apiFromPath(reqPath) {
  const match = reqPath.match(/^\/api\/([^/]+)/);
  return match ? match[1] : 'unknown';
}

function requestLogger(req, res, next) {
  const requestId = req.headers['x-request-id'] || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('x-request-id', requestId);

  const api = apiFromPath(req.path);
  const start = process.hrtime.bigint();

  logger.logEvent({
    api,
    event: 'request_received',
    request_id: requestId,
    payload_meta: {
      method: req.method,
      path: req.path,
      input_size_bytes: Number(req.headers['content-length']) || 0,
    },
  });

  res.on('finish', () => {
    const latencyMs = Number((process.hrtime.bigint() - start) / 1000000n);
    const isError = res.statusCode >= 400;
    logger.logEvent({
      api,
      event: isError ? 'request_failed' : 'request_completed',
      request_id: requestId,
      user_id: req.user?.id || null,
      status: isError ? 'error' : 'ok',
      latency_ms: latencyMs,
      payload_meta: {
        method: req.method,
        path: req.path,
        status_code: res.statusCode,
      },
    });
  });

  next();
}

function errorLogger(err, req, res, next) {
  logger.logEvent({
    api: apiFromPath(req.path),
    event: 'request_error',
    request_id: req.requestId || null,
    user_id: req.user?.id || null,
    status: 'error',
    error: {
      message: err.message,
      stack: err.stack,
      name: err.name,
    },
    payload_meta: {
      method: req.method,
      path: req.path,
    },
  });
  next(err);
}

module.exports = { requestLogger, errorLogger };
