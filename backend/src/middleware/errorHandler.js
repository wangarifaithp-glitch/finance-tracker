export function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      code: 'NOT_FOUND',
      message: 'The requested resource was not found.',
    },
  })
}

export function errorHandler(error, _req, res, _next) {
  const isDuplicate = error.code === '23505'
  const status = isDuplicate
    ? 409
    : Number.isInteger(error.status)
      ? error.status
      : 500
  const code = isDuplicate
    ? 'CONFLICT'
    : error.code || (status >= 500 ? 'INTERNAL_ERROR' : 'REQUEST_ERROR')

  if (status >= 500) {
    console.error('Finance Tracker backend error:', error)
  }

  res.status(status).json({
    error: {
      code,
      message: isDuplicate
        ? 'A record with the same unique value already exists.'
        : error.expose
          ? error.message
          : 'The request could not be completed.',
    },
  })
}
