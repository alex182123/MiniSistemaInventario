import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { pool, asegurarBd } from './db.js';
import { ErrorApi } from './errores.js';
import { rutasAuth, rutasUsuarios } from './rutas/auth.js';
import { rutasInventario } from './rutas/inventario.js';

// App de Express sin app.listen(): la usan server.js (local / Render) y api/index.js (Vercel).
const app = express();
app.set('trust proxy', 1); // detrás del proxy de Vercel/Render (necesario para el límite de intentos de login)
app.disable('x-powered-by');
app.use(helmet());
app.use(
  cors({
    origin(origen, cb) {
      // Sin origen: curl, health checks. En desarrollo sin lista: cualquier origen (pruebas desde el móvil en la LAN).
      // En Vercel el frontend está en el mismo dominio y no necesita CORS.
      if (!origen || (!config.produccion && !config.corsOrigenes.length)) return cb(null, true);
      cb(null, config.corsOrigenes.includes(origen));
    },
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 86400,
  }),
);
app.use(express.json({ limit: '100kb' }));

// Crea la base y las tablas si faltan (una vez por instancia; no borra nada).
app.use(async (_req, _res, next) => {
  await asegurarBd();
  next();
});

// Health check: comprueba también la conexión a la base de datos.
app.get('/api/salud', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ ok: true });
});

app.use('/api/auth', rutasAuth);
app.use('/api/usuarios', rutasUsuarios);
app.use('/api', rutasInventario);

app.use((_req, _res, next) => next(new ErrorApi(404, 'Ruta no encontrada.')));

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof ErrorApi) return res.status(err.status).json({ error: err.message });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
  console.error(err);
  res.status(500).json({ error: 'Error interno del servidor.' });
});

export default app;
