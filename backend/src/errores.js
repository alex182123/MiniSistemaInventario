/** Error con código HTTP y mensaje apto para mostrar al usuario. */
export class ErrorApi extends Error {
  constructor(status, mensaje) {
    super(mensaje);
    this.status = status;
  }
}

export const malaPeticion = (msg) => new ErrorApi(400, msg);
export const noEncontrado = (msg = 'No encontrado.') => new ErrorApi(404, msg);
export const conflicto = (msg) => new ErrorApi(409, msg);

/** Texto limpio: recorta y colapsa espacios. */
export function texto(valor, { campo, max, obligatorio = false }) {
  const v = String(valor ?? '').trim().replace(/\s+/g, ' ');
  if (obligatorio && !v) throw malaPeticion(`${campo} es obligatorio.`);
  if (v.length > max) throw malaPeticion(`${campo} admite como máximo ${max} caracteres.`);
  return v;
}

/** Id numérico positivo o null. */
export function idOpcional(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw malaPeticion('Identificador inválido.');
  return n;
}

export function idRequerido(valor) {
  const n = idOpcional(valor);
  if (n === null) throw malaPeticion('Identificador inválido.');
  return n;
}

export const esDuplicado = (err) => err?.code === 'ER_DUP_ENTRY' || err?.errno === 1062;
