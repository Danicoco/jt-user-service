'use strict';

// Never reflect client addresses, paths or query strings in API responses.
module.exports = (_req, _res, next) => {
  const error = new Error('Route not found');
  error.code = 404;
  error.isOperational = true;
  next(error);
};
