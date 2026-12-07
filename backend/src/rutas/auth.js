import { Router } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import rateLimit from 'express-rate-limit';
import { pool, enTransaccion } from '../db.js';
import { config } from '../config.js';
import { ErrorApi, malaPeticion, conflicto, texto, esDuplicado } from '../errores.js';

const COSTO_BCRYPT = 10;
// Hash válido de una clave aleatoria: el login tarda lo mismo exista o no el usuario.
const HASH_FALSO = bcrypt.hashSync(crypto.randomUUID(), COSTO_BCRYPT);
export const publico = (u) => ({ id: u.id, usuario: u.usuario, nombre: u.nombre, rol: u.rol });

const firmar = (u) => jwt.sign({ sub: String(u.id) }, config.jwtSecreto, { expiresIn: config.jwtDuracion });

export function validarUsuario(valor) {
  const u = texto(valor, { campo: 'El usuario', max: 50, obligatorio: true }).toLowerCase();
  if (!/^[a-z0-9._-]{3,50}$/.test(u)) {
    throw malaPeticion('El usuario debe tener 3 a 50 caracteres: letras, números, punto, guion o guion bajo.');
  }
  return u;
}

export function validarClave(valor) {
  const c = String(valor ?? '');
  if (c.length < 6) throw malaPeticion('La contraseña debe tener al menos 6 caracteres.');
  if (c.length > 72) throw malaPeticion('La contraseña admite como máximo 72 caracteres.');
  return c;
}

export const hashClave = (clave) => bcrypt.hash(clave, COSTO_BCRYPT);

/** Middleware: exige un token válido y deja el usuario en req.usuario. */
export async function requiereSesion(req, _res, next) {
  const [tipo, token] = (req.get('authorization') ?? '').split(' ');
  if (tipo !== 'Bearer' || !token) throw new ErrorApi(401, 'Inicia sesión para continuar.');
  let datos;
  try {
    datos = jwt.verify(token, config.jwtSecreto);
  } catch {
    throw new ErrorApi(401, 'Tu sesión expiró. Inicia sesión de nuevo.');
  }
  // Se consulta en cada petición para que borrar un usuario o cambiar su rol tenga efecto inmediato.
  const [[u]] = await pool.query('SELECT id, usuario, nombre, rol FROM usuarios WHERE id = ?', [Number(datos.sub)]);
  if (!u) throw new ErrorApi(401, 'Tu usuario ya no existe.');
  req.usuario = u;
  next();
}

export function requiereAdmin(req, _res, next) {
  if (req.usuario?.rol !== 'admin') throw new ErrorApi(403, 'Solo un administrador puede hacer esto.');
  next();
}

const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Demasiados intentos. Espera unos minutos e inténtalo de nuevo.' },
});

export const rutasAuth = Router();

/** ¿Ya existe algún usuario? Si no, el frontend muestra la configuración inicial. */
rutasAuth.get('/estado', async (_req, res) => {
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM usuarios');
  res.json({ configurado: n > 0 });
});

/** Crea el primer usuario (administrador). Solo funciona si no hay ningún usuario. */
rutasAuth.post('/configurar', limiteLogin, async (req, res) => {
  const usuario = validarUsuario(req.body?.usuario);
  const nombre = texto(req.body?.nombre, { campo: 'El nombre', max: 100, obligatorio: true });
  const claveHash = await hashClave(validarClave(req.body?.clave));

  const u = await enTransaccion(async (con) => {
    const [[{ n }]] = await con.query('SELECT COUNT(*) AS n FROM usuarios');
    if (n > 0) throw conflicto('El sistema ya está configurado. Inicia sesión.');
    const [r] = await con.query(
      "INSERT INTO usuarios (usuario, nombre, clave_hash, rol, creado) VALUES (?, ?, ?, 'admin', ?)",
      [usuario, nombre, claveHash, new Date()],
    );
    return { id: r.insertId, usuario, nombre, rol: 'admin' };
  });
  res.status(201).json({ token: firmar(u), usuario: publico(u) });
});

rutasAuth.post('/login', limiteLogin, async (req, res) => {
  const usuario = String(req.body?.usuario ?? '').trim().toLowerCase();
  const clave = String(req.body?.clave ?? '');
  const [[u]] = await pool.query('SELECT * FROM usuarios WHERE usuario = ?', [usuario]);
  const ok = await bcrypt.compare(clave, u?.clave_hash ?? HASH_FALSO);
  if (!u || !ok) throw new ErrorApi(401, 'Usuario o contraseña incorrectos.');
  res.json({ token: firmar(u), usuario: publico(u) });
});

rutasAuth.get('/yo', requiereSesion, (req, res) => {
  res.json({ usuario: publico(req.usuario) });
});

rutasAuth.put('/clave', requiereSesion, async (req, res) => {
  const [[u]] = await pool.query('SELECT clave_hash FROM usuarios WHERE id = ?', [req.usuario.id]);
  if (!(await bcrypt.compare(String(req.body?.actual ?? ''), u.clave_hash))) {
    throw malaPeticion('La contraseña actual no es correcta.');
  }
  const claveHash = await hashClave(validarClave(req.body?.nueva));
  await pool.query('UPDATE usuarios SET clave_hash = ? WHERE id = ?', [claveHash, req.usuario.id]);
  res.json({ ok: true });
});

// ---------- Administración de usuarios (solo admin) ----------

export const rutasUsuarios = Router();
rutasUsuarios.use(requiereSesion, requiereAdmin);

rutasUsuarios.get('/', async (_req, res) => {
  const [filas] = await pool.query('SELECT id, usuario, nombre, rol FROM usuarios ORDER BY nombre');
  res.json(filas);
});

rutasUsuarios.post('/', async (req, res) => {
  const usuario = validarUsuario(req.body?.usuario);
  const nombre = texto(req.body?.nombre, { campo: 'El nombre', max: 100, obligatorio: true });
  const rol = req.body?.rol === 'admin' ? 'admin' : 'usuario';
  const claveHash = await hashClave(validarClave(req.body?.clave));
  try {
    const [r] = await pool.query(
      'INSERT INTO usuarios (usuario, nombre, clave_hash, rol, creado) VALUES (?, ?, ?, ?, ?)',
      [usuario, nombre, claveHash, rol, new Date()],
    );
    res.status(201).json({ id: r.insertId, usuario, nombre, rol });
  } catch (err) {
    if (esDuplicado(err)) throw conflicto(`El usuario "${usuario}" ya existe.`);
    throw err;
  }
});

/** Restablece la contraseña de otro usuario. */
rutasUsuarios.put('/:id/clave', async (req, res) => {
  const claveHash = await hashClave(validarClave(req.body?.clave));
  const [r] = await pool.query('UPDATE usuarios SET clave_hash = ? WHERE id = ?', [claveHash, Number(req.params.id)]);
  if (!r.affectedRows) throw new ErrorApi(404, 'Usuario no encontrado.');
  res.json({ ok: true });
});

rutasUsuarios.delete('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (id === req.usuario.id) throw malaPeticion('No puedes borrar tu propio usuario.');
  // El historial conserva el nombre de quien hizo cada movimiento.
  const [r] = await pool.query('DELETE FROM usuarios WHERE id = ?', [id]);
  if (!r.affectedRows) throw new ErrorApi(404, 'Usuario no encontrado.');
  res.status(204).end();
});
