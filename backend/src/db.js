import mysql from 'mysql2/promise';
import { config } from './config.js';

// Compatible con MySQL / MariaDB (XAMPP) y TiDB Cloud.
// Todas las fechas se guardan y leen en UTC.

const conexionBase = {
  host: config.db.host,
  port: config.db.port,
  user: config.db.user,
  password: config.db.password,
  timezone: 'Z',
  dateStrings: false,
  ssl: config.db.ssl ? { minVersion: 'TLSv1.2', rejectUnauthorized: true } : undefined,
};

export const pool = mysql.createPool({
  ...conexionBase,
  database: config.db.database,
  charset: 'utf8mb4_unicode_ci',
  // En Vercel cada instancia de la función tiene su propio pool: pocas conexiones y se liberan pronto.
  connectionLimit: process.env.VERCEL ? 2 : 10,
  maxIdle: process.env.VERCEL ? 1 : 10,
  idleTimeout: 60_000,
  waitForConnections: true,
  enableKeepAlive: true,
});

// Cada conexión nueva trabaja en UTC (afecta a CURRENT_TIMESTAMP).
pool.pool.on('connection', (con) => con.query("SET time_zone = '+00:00'"));

const ESQUEMA = [
  `CREATE TABLE IF NOT EXISTS usuarios (
    id INT AUTO_INCREMENT PRIMARY KEY,
    usuario VARCHAR(50) NOT NULL,
    nombre VARCHAR(100) NOT NULL,
    clave_hash VARCHAR(100) NOT NULL,
    rol ENUM('admin', 'usuario') NOT NULL DEFAULT 'usuario',
    creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_usuarios_usuario (usuario)
  ) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS ubicaciones (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(100) NOT NULL,
    creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_ubicaciones_nombre (nombre)
  ) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS productos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    nombre VARCHAR(200) NOT NULL,
    ubicacion_id INT NULL,
    cantidad INT NOT NULL DEFAULT 0,
    creado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    actualizado DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_productos_nombre (nombre),
    KEY idx_productos_ubicacion (ubicacion_id),
    CONSTRAINT fk_productos_ubicacion FOREIGN KEY (ubicacion_id) REFERENCES ubicaciones (id) ON DELETE SET NULL
  ) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS movimientos (
    id INT AUTO_INCREMENT PRIMARY KEY,
    producto_id INT NULL,
    producto_nombre VARCHAR(200) NOT NULL,
    tipo ENUM('entrada', 'salida') NOT NULL,
    motivo VARCHAR(50) NULL,
    cantidad INT NOT NULL,
    saldo INT NOT NULL,
    nota VARCHAR(500) NOT NULL DEFAULT '',
    usuario_id INT NULL,
    usuario_nombre VARCHAR(100) NULL,
    fecha DATETIME(3) NOT NULL,
    KEY idx_movimientos_fecha (fecha),
    KEY idx_movimientos_producto (producto_id),
    CONSTRAINT fk_movimientos_producto FOREIGN KEY (producto_id) REFERENCES productos (id) ON DELETE SET NULL,
    CONSTRAINT fk_movimientos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL
  ) DEFAULT CHARSET = utf8mb4 COLLATE = utf8mb4_unicode_ci`,
];

/** Crea la base de datos y las tablas si no existen. Nunca borra ni modifica datos existentes. */
async function inicializarBd() {
  const con = await mysql.createConnection(conexionBase);
  try {
    await con.query(
      `CREATE DATABASE IF NOT EXISTS \`${config.db.database}\` DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
  } finally {
    await con.end();
  }
  for (const sql of ESQUEMA) await pool.query(sql);
}

let inicializacion = null;

/** Ejecuta inicializarBd() una sola vez por proceso (o reintenta si falló). */
export function asegurarBd() {
  inicializacion ??= inicializarBd().catch((err) => {
    inicializacion = null;
    throw err;
  });
  return inicializacion;
}

/** Ejecuta fn(conexion) dentro de una transacción. */
export async function enTransaccion(fn) {
  const con = await pool.getConnection();
  try {
    await con.beginTransaction();
    const resultado = await fn(con);
    await con.commit();
    return resultado;
  } catch (err) {
    await con.rollback().catch(() => {});
    throw err;
  } finally {
    con.release();
  }
}
