// Servidor tradicional: desarrollo local y Render. En Vercel se usa app.js directamente.
import app from './app.js';
import { config } from './config.js';
import { asegurarBd } from './db.js';

try {
  await asegurarBd();
  app.listen(config.puerto, () => {
    console.log(`API escuchando en el puerto ${config.puerto} (BD ${config.db.host}:${config.db.port}/${config.db.database})`);
  });
} catch (err) {
  console.error('No se pudo iniciar la base de datos:', err.message);
  process.exit(1);
}
