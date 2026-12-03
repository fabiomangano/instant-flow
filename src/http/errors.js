class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function handleHttpError(err, req, res, next) {
  if (res.headersSent) return next(err);

  let error = err;
  if (!(error instanceof HttpError)) {
    if (err.type === 'entity.too.large') {
      error = new HttpError(413, 'REQUEST_TOO_LARGE', 'Request body exceeds the allowed size.');
    } else if ((err.expose && err.status >= 400 && err.status < 500) || (err instanceof URIError && err.status === 400)) {
      error = new HttpError(err.status, 'INVALID_REQUEST', 'The request could not be parsed.');
    } else {
      console.error('Request failed', err);
      error = new HttpError(500, 'INTERNAL_ERROR', 'Internal server error.');
    }
  }

  return res.status(error.status).json({code: error.code, message: error.message});
}

module.exports = {HttpError, handleHttpError};
