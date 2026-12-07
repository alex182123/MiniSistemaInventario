# Mini Inventario

Inventario compartido para web y móvil: los mismos datos desde cualquier dispositivo.

```
frontend/     PWA (Vite, JS)
backend/      API REST (Node + Express + mysql2)
  src/app.js    la app de Express (la usa Vercel; exporta la app)
  src/server.js servidor para desarrollo local y Render
vercel.json   despliegue en Vercel: dos servicios (frontend y API) en un solo proyecto y dominio
render.yaml   alternativa: backend en Render

Base de datos: MySQL/MariaDB (XAMPP) en local, TiDB Cloud en producción.
```

## Funciones

- **Usuarios:** cada persona entra con su usuario; todos comparten el mismo inventario y cada movimiento registra quién lo hizo. El primer usuario (creado en la pantalla de configuración inicial) es administrador y puede crear, borrar y restablecer la contraseña de los demás desde el menú de cuenta.
- **Nombre por cámara:** foto de la etiqueta → el texto se lee en el propio dispositivo (Tesseract.js). Las líneas aparecen de mayor a menor tamaño; se tocan en orden para formar el nombre.
- **Ubicaciones** como catálogo (pestaña Ubicaciones), elegibles en un select que también permite «＋ Agregar ubicación…».
- **Entradas y salidas:** el stock solo cambia con movimientos. Las salidas exigen motivo (Venta, Consumo interno, Merma / daño, Vencimiento, Devolución a proveedor, Traslado, Otro; con «Otro» la nota es obligatoria). El servidor bloquea la fila del producto en cada movimiento: nunca queda stock negativo aunque dos personas registren salidas a la vez.
- Historial con saldo, filtros por tipo y motivo, exportación CSV de inventario y movimientos.
- Al volver a la app (cambiar de pestaña o de aplicación) se recargan los datos para ver los cambios de otros dispositivos.

La app necesita conexión a internet.

---

## Desarrollo local

Requisitos: Node 20+ y XAMPP con MySQL iniciado.

```bash
# Backend (crea la base "inventario" y sus tablas automáticamente)
cd backend
cp .env.example .env        # valores por defecto = XAMPP (root sin contraseña)
npm install
npm run dev                 # http://localhost:3000

# Frontend (otra terminal)
cd frontend
npm install
npm run dev                 # http://localhost:5173
```

Para probar desde el móvil en la misma Wi-Fi abre `http://<IP-de-tu-PC>:5173`; el frontend usa automáticamente `http://<IP-de-tu-PC>:3000` como API. Si Windows lo pide, permite Node en el firewall.

---

## Despliegue en Vercel (recomendado)

Frontend y API en **un solo proyecto de Vercel** y un solo dominio: la app llama a `/api` y no hace falta configurar CORS.

### 1. Subir a GitHub

```bash
git init
git add .
git commit -m "Mini inventario"
git branch -M main
git remote add origin https://github.com/<tu-usuario>/<repo>.git
git push -u origin main
```

`.env` está en `.gitignore`: las contraseñas no se suben.

### 2. Base de datos en TiDB Cloud

1. En https://tidbcloud.com crea un cluster **Serverless** (plan gratuito).
2. Abre el cluster → **Connect** → *Connect With: General*. Genera la contraseña y anota **Host**, **Port** (4000), **User** (formato `xxxxxx.root`) y **Password**.
3. No hace falta crear tablas: la API crea la base `inventario` y las tablas en su primera petición. Usa `CREATE ... IF NOT EXISTS`, así que **nunca borra ni modifica datos existentes**.

### 3. Proyecto en Vercel

1. https://vercel.com/new → importa el repositorio.
2. **Root Directory:** déjalo en la raíz del repositorio (`./`). Vercel lee `vercel.json` y crea dos servicios: `frontend` (Vite) y `mini-inventario-api` (Express, desde `backend/src/app.js`). Las rutas `/api/*` van a la API y el resto al frontend.
3. **Environment Variables:**

   | Variable | Valor |
   |---|---|
   | `DB_HOST` | host de TiDB |
   | `DB_PORT` | `4000` |
   | `DB_USER` | usuario de TiDB (`xxxxxx.root`) |
   | `DB_PASSWORD` | contraseña de TiDB |
   | `DB_NAME` | `inventario` |
   | `DB_SSL` | `true` |
   | `JWT_SECRET` | texto aleatorio largo (ver abajo) |

   Genera `JWT_SECRET` con:
   ```bash
   node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
   ```
   No definas `VITE_API_URL` ni `CORS_ORIGINS`.
4. Deploy. Comprueba `https://<tu-proyecto>.vercel.app/api/salud` → `{"ok":true}`.

> Si cambias variables de entorno después, haz **Redeploy** para que se apliquen.

### 4. Primer uso

Abre la URL **en cuanto termine el despliegue** y crea la cuenta de administrador: mientras no exista ningún usuario, cualquiera que abra la app podría crearla. Luego crea los usuarios de tu equipo desde el menú de cuenta (círculo con tus iniciales).

En el móvil, abre la URL y usa «Agregar a pantalla de inicio» / «Instalar app».

### Notas

- El plan **Hobby** (gratis) de Vercel es solo para uso personal/no comercial; para un negocio corresponde el plan Pro.
- El límite de intentos de login se guarda en memoria de cada instancia de la función: en Vercel protege menos que en un servidor único.
- Los datos viven en TiDB. Redesplegar, cambiar de Vercel a Render o borrar el proyecto de Vercel no los afecta.

---

## Alternativa: backend en Render

Si prefieres el backend en Render (servidor tradicional, sin restricción comercial en el plan gratis, pero se duerme tras 15 min sin uso y tarda ~1 min en despertar):

1. Render → **New → Blueprint** → el repositorio (usa `render.yaml`). Completa `DB_HOST`, `DB_USER`, `DB_PASSWORD`; `JWT_SECRET` se genera solo.
2. Frontend en Vercel con **Root Directory:** `frontend` y la variable `VITE_API_URL` = `https://<tu-servicio>.onrender.com`.
3. En Render, `CORS_ORIGINS` = la URL de Vercel.

---

## API

Todas las rutas (salvo `/api/salud` y `/api/auth/estado|configurar|login`) requieren `Authorization: Bearer <token>`.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/salud` | Health check (incluye BD) |
| GET | `/api/auth/estado` | `{ configurado }` |
| POST | `/api/auth/configurar` | Crea el primer administrador |
| POST | `/api/auth/login` | `{ usuario, clave }` → `{ token, usuario }` |
| GET | `/api/auth/yo` | Usuario actual |
| PUT | `/api/auth/clave` | `{ actual, nueva }` |
| GET/POST | `/api/usuarios` | Listar / crear (admin) |
| PUT | `/api/usuarios/:id/clave` | Restablecer contraseña (admin) |
| DELETE | `/api/usuarios/:id` | Borrar (admin) |
| GET/POST | `/api/ubicaciones` | Listar / crear |
| PUT/DELETE | `/api/ubicaciones/:id` | Renombrar / borrar |
| GET/POST | `/api/productos` | Listar / crear (`cantidadInicial` genera una entrada) |
| PUT/DELETE | `/api/productos/:id` | Editar nombre y ubicación / borrar |
| GET | `/api/movimientos?productoId=&limite=` | Historial (más reciente primero) |
| POST | `/api/movimientos` | `{ productoId, tipo, cantidad, motivo?, nota? }` |
| GET | `/api/motivos-salida` | Lista de motivos |
