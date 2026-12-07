import { Router } from 'express';
import { pool, enTransaccion } from '../db.js';
import { requiereSesion } from './auth.js';
import { malaPeticion, noEncontrado, conflicto, texto, idOpcional, idRequerido, esDuplicado } from '../errores.js';

export const MOTIVOS_SALIDA = [
  'Venta',
  'Consumo interno',
  'Merma / daño',
  'Vencimiento',
  'Devolución a proveedor',
  'Traslado',
  'Otro',
];

// Filas de BD -> JSON en camelCase
const ubicacionJson = (f) => ({ id: f.id, nombre: f.nombre, creado: f.creado });
const productoJson = (f) => ({
  id: f.id,
  nombre: f.nombre,
  ubicacionId: f.ubicacion_id,
  cantidad: f.cantidad,
  creado: f.creado,
  actualizado: f.actualizado,
});
const movimientoJson = (f) => ({
  id: f.id,
  productoId: f.producto_id,
  productoNombre: f.producto_nombre,
  tipo: f.tipo,
  motivo: f.motivo,
  cantidad: f.cantidad,
  saldo: f.saldo,
  nota: f.nota,
  usuarioNombre: f.usuario_nombre,
  fecha: f.fecha,
});

export const rutasInventario = Router();
rutasInventario.use(requiereSesion);

rutasInventario.get('/motivos-salida', (_req, res) => res.json(MOTIVOS_SALIDA));

// ---------- Ubicaciones ----------

const nombreUbicacion = (v) => texto(v, { campo: 'El nombre de la ubicación', max: 100, obligatorio: true });

async function guardandoUbicacion(nombre, fn) {
  try {
    return await fn();
  } catch (err) {
    // La colación utf8mb4_unicode_ci compara sin distinguir mayúsculas ni tildes.
    if (esDuplicado(err)) {
      const [[otra]] = await pool.query('SELECT nombre FROM ubicaciones WHERE nombre = ?', [nombre]);
      throw conflicto(`Ya existe la ubicación "${otra?.nombre ?? nombre}".`);
    }
    throw err;
  }
}

rutasInventario.get('/ubicaciones', async (_req, res) => {
  const [filas] = await pool.query('SELECT * FROM ubicaciones ORDER BY nombre');
  res.json(filas.map(ubicacionJson));
});

rutasInventario.post('/ubicaciones', async (req, res) => {
  const nombre = nombreUbicacion(req.body?.nombre);
  const creado = new Date();
  const [r] = await guardandoUbicacion(nombre, () =>
    pool.query('INSERT INTO ubicaciones (nombre, creado) VALUES (?, ?)', [nombre, creado]),
  );
  res.status(201).json({ id: r.insertId, nombre, creado });
});

rutasInventario.put('/ubicaciones/:id', async (req, res) => {
  const id = idRequerido(req.params.id);
  const nombre = nombreUbicacion(req.body?.nombre);
  const [r] = await guardandoUbicacion(nombre, () =>
    pool.query('UPDATE ubicaciones SET nombre = ? WHERE id = ?', [nombre, id]),
  );
  if (!r.affectedRows) throw noEncontrado('La ubicación ya no existe.');
  res.json({ id, nombre });
});

/** Solo se puede borrar si ningún producto la usa: todo producto debe tener ubicación. */
rutasInventario.delete('/ubicaciones/:id', async (req, res) => {
  const id = idRequerido(req.params.id);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM productos WHERE ubicacion_id = ?', [id]);
  if (n > 0) {
    throw conflicto(
      `No se puede borrar: ${n} producto${n === 1 ? ' la usa' : 's la usan'}. Muévelos a otra ubicación primero.`,
    );
  }
  const [r] = await pool.query('DELETE FROM ubicaciones WHERE id = ?', [id]);
  if (!r.affectedRows) throw noEncontrado('La ubicación ya no existe.');
  res.status(204).end();
});

// ---------- Productos ----------

const nombreProducto = (v) => texto(v, { campo: 'El nombre del producto', max: 200, obligatorio: true });

/** La ubicación es obligatoria en todo producto. */
function ubicacionRequerida(valor) {
  const id = idOpcional(valor);
  if (id === null) throw malaPeticion('Selecciona la ubicación del producto.');
  return id;
}

async function verificarUbicacion(con, ubicacionId) {
  const [[u]] = await con.query('SELECT id FROM ubicaciones WHERE id = ?', [ubicacionId]);
  if (!u) throw malaPeticion('La ubicación seleccionada ya no existe.');
}

rutasInventario.get('/productos', async (_req, res) => {
  const [filas] = await pool.query('SELECT * FROM productos ORDER BY nombre');
  res.json(filas.map(productoJson));
});

/** Crea el producto y, si hay cantidad inicial, registra la entrada correspondiente. */
rutasInventario.post('/productos', async (req, res) => {
  const nombre = nombreProducto(req.body?.nombre);
  const ubicacionId = ubicacionRequerida(req.body?.ubicacionId);
  const cantidad = Number(req.body?.cantidadInicial ?? 0);
  if (!Number.isInteger(cantidad) || cantidad < 0) throw malaPeticion('La cantidad inicial no es válida.');

  const producto = await enTransaccion(async (con) => {
    await verificarUbicacion(con, ubicacionId);
    const fecha = new Date();
    const [r] = await con.query(
      'INSERT INTO productos (nombre, ubicacion_id, cantidad, creado, actualizado) VALUES (?, ?, ?, ?, ?)',
      [nombre, ubicacionId, cantidad, fecha, fecha],
    );
    if (cantidad > 0) {
      await con.query(
        `INSERT INTO movimientos (producto_id, producto_nombre, tipo, cantidad, saldo, nota, usuario_id, usuario_nombre, fecha)
         VALUES (?, ?, 'entrada', ?, ?, 'Inventario inicial', ?, ?, ?)`,
        [r.insertId, nombre, cantidad, cantidad, req.usuario.id, req.usuario.nombre, fecha],
      );
    }
    return { id: r.insertId, nombre, ubicacionId, cantidad, creado: fecha, actualizado: fecha };
  });
  res.status(201).json(producto);
});

/** Cambia nombre y ubicación. La cantidad solo cambia con movimientos. */
rutasInventario.put('/productos/:id', async (req, res) => {
  const id = idRequerido(req.params.id);
  const nombre = nombreProducto(req.body?.nombre);
  const ubicacionId = ubicacionRequerida(req.body?.ubicacionId);
  await verificarUbicacion(pool, ubicacionId);
  const [r] = await pool.query('UPDATE productos SET nombre = ?, ubicacion_id = ?, actualizado = ? WHERE id = ?', [
    nombre,
    ubicacionId,
    new Date(),
    id,
  ]);
  if (!r.affectedRows) throw noEncontrado('El producto ya no existe.');
  const [[f]] = await pool.query('SELECT * FROM productos WHERE id = ?', [id]);
  res.json(productoJson(f));
});

/** Borra el producto; su historial se conserva (guarda el nombre). */
rutasInventario.delete('/productos/:id', async (req, res) => {
  const [r] = await pool.query('DELETE FROM productos WHERE id = ?', [idRequerido(req.params.id)]);
  if (!r.affectedRows) throw noEncontrado('El producto ya no existe.');
  res.status(204).end();
});

// ---------- Movimientos ----------

rutasInventario.get('/movimientos', async (req, res) => {
  const productoId = idOpcional(req.query.productoId);
  const limite = Math.min(Math.max(parseInt(req.query.limite, 10) || 500, 1), 100000);
  const [filas] = productoId
    ? await pool.query('SELECT * FROM movimientos WHERE producto_id = ? ORDER BY fecha DESC, id DESC LIMIT ?', [productoId, limite])
    : await pool.query('SELECT * FROM movimientos ORDER BY fecha DESC, id DESC LIMIT ?', [limite]);
  res.json(filas.map(movimientoJson));
});

/** Registra una entrada o salida y actualiza el stock en la misma transacción. */
rutasInventario.post('/movimientos', async (req, res) => {
  const productoId = idRequerido(req.body?.productoId);
  const tipo = req.body?.tipo;
  const cantidad = Number(req.body?.cantidad);
  const nota = texto(req.body?.nota, { campo: 'La nota', max: 500 });
  let motivo = req.body?.motivo ?? null;

  if (tipo !== 'entrada' && tipo !== 'salida') throw malaPeticion('Tipo de movimiento inválido.');
  if (!Number.isInteger(cantidad) || cantidad <= 0) throw malaPeticion('La cantidad debe ser mayor que 0.');
  if (tipo === 'salida') {
    if (!MOTIVOS_SALIDA.includes(motivo)) throw malaPeticion('Selecciona el motivo de la salida.');
    if (motivo === 'Otro' && !nota) throw malaPeticion('Con el motivo "Otro", escribe una nota explicando la salida.');
  } else {
    motivo = null;
  }

  const movimiento = await enTransaccion(async (con) => {
    // Bloquea la fila del producto: dos salidas simultáneas no pueden dejar el stock negativo.
    const [[p]] = await con.query('SELECT id, nombre, cantidad FROM productos WHERE id = ? FOR UPDATE', [productoId]);
    if (!p) throw noEncontrado('El producto ya no existe.');
    const saldo = p.cantidad + (tipo === 'entrada' ? cantidad : -cantidad);
    if (saldo < 0) throw conflicto(`Stock insuficiente: hay ${p.cantidad} y se intenta sacar ${cantidad}.`);

    const fecha = new Date();
    await con.query('UPDATE productos SET cantidad = ?, actualizado = ? WHERE id = ?', [saldo, fecha, productoId]);
    const [r] = await con.query(
      `INSERT INTO movimientos (producto_id, producto_nombre, tipo, motivo, cantidad, saldo, nota, usuario_id, usuario_nombre, fecha)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [productoId, p.nombre, tipo, motivo, cantidad, saldo, nota, req.usuario.id, req.usuario.nombre, fecha],
    );
    return {
      id: r.insertId,
      productoId,
      productoNombre: p.nombre,
      tipo,
      motivo,
      cantidad,
      saldo,
      nota,
      usuarioNombre: req.usuario.nombre,
      fecha,
    };
  });
  res.status(201).json(movimiento);
});
