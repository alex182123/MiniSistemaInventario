// Configuración leída de variables de entorno.
// En local: backend/.env (ver .env.example). En Render: Environment del servicio.

const env = process.env;
const produccion = env.NODE_ENV === 'production';

function requerida(nombre, valorDev) {
  const v = env[nombre];
  if (v) return v;
  if (!produccion && valorDev !== undefined) return valorDev;
  throw new Error(`Falta la variable de entorno ${nombre}`);
}

export const config = {
  produccion,
  puerto: Number(env.PORT) || 3000,

  db: {
    host: requerida('DB_HOST', 'localhost'),
    port: Number(env.DB_PORT) || 3306,
    user: requerida('DB_USER', 'root'),
    password: env.DB_PASSWORD ?? '',
    database: requerida('DB_NAME', 'inventario'),
    // TiDB Cloud exige TLS. XAMPP local no lo usa.
    ssl: env.DB_SSL === 'true',
  },

  jwtSecreto: requerida('JWT_SECRET', 'solo-para-desarrollo-local'),
  jwtDuracion: env.JWT_EXPIRES_IN || '30d',

  // Orígenes permitidos (frontend). Separados por coma, p. ej.:
  // https://mi-inventario.vercel.app,http://localhost:5173
  // En desarrollo, si está vacío, se permite cualquier origen.
  corsOrigenes: (env.CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
};

if (produccion && config.jwtSecreto.length < 32) {
  throw new Error('JWT_SECRET debe tener al menos 32 caracteres en producción');
}
