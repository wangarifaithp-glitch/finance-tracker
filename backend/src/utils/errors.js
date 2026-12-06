export class AppError extends Error {
  constructor(message, status = 400, code = 'REQUEST_ERROR') {
    super(message)
    this.status = status
    this.code = code
    this.expose = status < 500 || status === 503
  }
}
