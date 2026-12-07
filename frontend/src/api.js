// Cliente de la API del backend. Expone las mismas operaciones que antes hacía IndexedDB.
// Los ids se convierten a texto para compararlos directamente con los data-id del DOM.

// - VITE_API_URL definida (p. ej. backend en Render): se usa esa URL.
// - Producción sin VITE_API_URL (Vercel): la API está en el mismo dominio, /api.
// - Desarrollo: el backend corre en el mismo equipo, puerto 3000 (también funciona desde el móvil en la LAN).
const BASE = (
  import.meta.env.VITE_API_URL ??
  (import.meta.env.DEV ? `${location.protocol}//${location.hostname}:3000` : '')
).replace(/\/$/, '');

const CLAVE_TOKEN = 'inventario.token';
let token = localStorage.getItem(CLAVE_TOKEN);
let alExpirarSesion = () => {};

export const haySesion = () => !!token;
export function onSesionExpirada(fn) {
  alExpirarSesion = fn;
}
function guardarToken(t) {
  token = t;
  if (t) localStorage.setItem(CLAVE_TOKEN, t);
  else localStorage.removeItem(CLAVE_TOKEN);
}

export class ErrorApi extends Error {
  constructor(mensaje, status = 0) {
    super(mensaje);
    this.status = status;
  }
}

async function pedir(ruta, { metodo = 'GET', cuerpo } = {}) {
  let r;
  try {
    r = await fetch(BASE + '/api' + ruta, {
      method: metodo,
      headers: {
        ...(cuerpo !== undefined && { 'Content-Type': 'application/json' }),
        ...(token && { Authorization: `Bearer ${token}` }),
      },
      body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
    });
  } catch {
    throw new ErrorApi('No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.');
  }
  if (r.status === 204) return null;
  const datos = await r.json().catch(() => null);
  if (!r.ok) {
    if (r.status === 401 && token) {
      guardarToken(null);
      alExpirarSesion();
    }
    throw new ErrorApi(datos?.error ?? `Error del servidor (${r.status}).`, r.status);
  }
  return datos;
}

const sid = (v) => (v === null || v === undefined ? null : String(v));
const producto = (p) => ({ ...p, id: sid(p.id), ubicacionId: sid(p.ubicacionId) });
const ubicacion = (u) => ({ ...u, id: sid(u.id) });
const movimiento = (m) => ({ ...m, id: sid(m.id), productoId: sid(m.productoId) });

// ---------- Sesión ----------

export const estadoSistema = () => pedir('/auth/estado');

export async function configurar({ usuario, nombre, clave }) {
  const r = await pedir('/auth/configurar', { metodo: 'POST', cuerpo: { usuario, nombre, clave } });
  guardarToken(r.token);
  return r.usuario;
}

export async function iniciarSesion({ usuario, clave }) {
  const r = await pedir('/auth/login', { metodo: 'POST', cuerpo: { usuario, clave } });
  guardarToken(r.token);
  return r.usuario;
}

export const cerrarSesion = () => guardarToken(null);
export const yo = async () => (await pedir('/auth/yo')).usuario;
export const cambiarClave = (actual, nueva) => pedir('/auth/clave', { metodo: 'PUT', cuerpo: { actual, nueva } });

// ---------- Usuarios (admin) ----------

export const listarUsuarios = async () => (await pedir('/usuarios')).map((u) => ({ ...u, id: sid(u.id) }));
export const crearUsuario = (datos) => pedir('/usuarios', { metodo: 'POST', cuerpo: datos });
export const restablecerClave = (id, clave) => pedir(`/usuarios/${id}/clave`, { metodo: 'PUT', cuerpo: { clave } });
export const borrarUsuario = (id) => pedir(`/usuarios/${id}`, { metodo: 'DELETE' });

// ---------- Inventario ----------

export const motivosSalida = () => pedir('/motivos-salida');

export const listarUbicaciones = async () => (await pedir('/ubicaciones')).map(ubicacion);
export async function guardarUbicacion({ id, nombre }) {
  const r = id
    ? await pedir(`/ubicaciones/${id}`, { metodo: 'PUT', cuerpo: { nombre } })
    : await pedir('/ubicaciones', { metodo: 'POST', cuerpo: { nombre } });
  return ubicacion(r);
}
export const borrarUbicacion = (id) => pedir(`/ubicaciones/${id}`, { metodo: 'DELETE' });

export const listarProductos = async () => (await pedir('/productos')).map(producto);
export const crearProducto = async ({ nombre, ubicacionId, cantidadInicial }) =>
  producto(await pedir('/productos', { metodo: 'POST', cuerpo: { nombre, ubicacionId, cantidadInicial } }));
export const actualizarProducto = async ({ id, nombre, ubicacionId }) =>
  producto(await pedir(`/productos/${id}`, { metodo: 'PUT', cuerpo: { nombre, ubicacionId } }));
export const borrarProducto = (id) => pedir(`/productos/${id}`, { metodo: 'DELETE' });

export async function listarMovimientos(productoId = null, limite = 500) {
  const q = new URLSearchParams({ limite });
  if (productoId) q.set('productoId', productoId);
  return (await pedir(`/movimientos?${q}`)).map(movimiento);
}
export const registrarMovimiento = async (datos) =>
  movimiento(await pedir('/movimientos', { metodo: 'POST', cuerpo: datos }));
