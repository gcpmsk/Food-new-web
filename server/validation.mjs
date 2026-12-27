export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(ok, message = 'Invalid details', status = 400) {
  if (!ok) throw new AppError(message, status);
}
export function text(v, max = 160) {
  check(v == null || (typeof v === 'string' && v.length <= max && !/[<>\0]/.test(v)));
  return v?.trim() || '';
}
