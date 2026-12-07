import './style.css';
import { registerSW } from 'virtual:pwa-register';
import * as db from './api.js';
import { leerTexto, precargarOcr } from './ocr.js';

registerSW({ immediate: true });

const $ = (sel) => document.querySelector(sel);
const el = {
  titulo: $('#vista-titulo'),
  resumen: $('#resumen'),
  exportar: $('#btn-exportar'),
  nuevo: $('#btn-nuevo'),
  // productos
  buscar: $('#buscar'),
  filtroUbic: $('#filtro-ubic'),
  lista: $('#lista'),
  vacio: $('#vacio'),
  // movimientos
  buscarMov: $('#buscar-mov'),
  filtroMotivo: $('#filtro-motivo'),
  movs: $('#movs'),
  movsVacio: $('#movs-vacio'),
  // ubicaciones
  formUbic: $('#form-ubic'),
  nuevaUbic: $('#nueva-ubic'),
  ubicError: $('#ubic-error'),
  ubics: $('#ubics'),
  ubicsVacio: $('#ubics-vacio'),
  // diálogo producto
  dlgProd: $('#dlg-producto'),
  formProd: $('#dlg-producto form'),
  prodTitulo: $('#prod-titulo'),
  nombre: $('#nombre'),
  ubicacion: $('#ubicacion'),
  ubicInline: $('#ubic-inline'),
  ubicInlineNombre: $('#ubic-inline-nombre'),
  ubicInlineError: $('#ubic-inline-error'),
  bloqueInicial: $('#bloque-inicial'),
  cantidadInicial: $('#cantidad-inicial'),
  bloqueStock: $('#bloque-stock'),
  stockActual: $('#stock-actual'),
  historial: $('#historial'),
  prodError: $('#prod-error'),
  borrar: $('#btn-borrar'),
  foto: $('#foto'),
  ocrEstado: $('#ocr-estado'),
  chips: $('#ocr-chips'),
  // diálogo movimiento
  dlgMov: $('#dlg-mov'),
  formMov: $('#dlg-mov form'),
  movTitulo: $('#mov-titulo'),
  movProducto: $('#mov-producto'),
  movCantidad: $('#mov-cantidad'),
  movPreview: $('#mov-preview'),
  bloqueMotivo: $('#bloque-motivo'),
  movMotivo: $('#mov-motivo'),
  notaOpt: $('#nota-opt'),
  movNota: $('#mov-nota'),
  movError: $('#mov-error'),
};

function llenarMotivos(motivos) {
  const opciones = motivos.map((m) => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  el.movMotivo.innerHTML = '<option value="" disabled>Selecciona un motivo…</option>' + opciones;
  el.filtroMotivo.innerHTML = '<option value="">Todos los motivos</option>' + opciones;
}

const estado = {
  vista: 'productos',
  productos: [],
  ubicaciones: [],
  movimientos: [],
  editandoId: null, // producto abierto en el diálogo
  movProductoId: null, // producto del diálogo de movimiento
};
let lineasOcr = [];
let seleccion = []; // índices de lineasOcr en el orden en que se tocaron

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const norm = (s) =>
  String(s ?? '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const fmtFecha = new Intl.DateTimeFormat('es', { dateStyle: 'short', timeStyle: 'short' });
const fecha = (iso) => fmtFecha.format(new Date(iso));
const nombreUbic = (id) => estado.ubicaciones.find((u) => u.id === id)?.nombre ?? '';
const entero = (input) => parseInt(input.value, 10) || 0;

function mostrarError(nodo, msg) {
  nodo.textContent = msg ?? '';
  nodo.hidden = !msg;
}

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  clearTimeout(toastTimer);
  // popover: se muestra por encima de los diálogos abiertos.
  if (t.showPopover) {
    if (t.matches(':popover-open')) t.hidePopover();
    t.showPopover();
  } else t.hidden = false;
  toastTimer = setTimeout(() => (t.hidePopover ? t.hidePopover() : (t.hidden = true)), 4000);
}

// Red de seguridad: cualquier error no manejado se muestra en vez de fallar en silencio.
window.addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  if (e.reason?.status !== 401) toast(e.reason?.message ?? 'Ocurrió un error.');
});

/** Desactiva los botones del formulario mientras dura la petición (evita registros dobles). */
async function ocupado(form, fn) {
  if (form.dataset.ocupado) return;
  form.dataset.ocupado = '1';
  const botones = [...form.querySelectorAll('button')];
  botones.forEach((b) => (b.disabled = true));
  try {
    return await fn();
  } finally {
    delete form.dataset.ocupado;
    botones.forEach((b) => (b.disabled = false));
  }
}

async function cargar() {
  try {
    [estado.productos, estado.ubicaciones, estado.movimientos] = await Promise.all([
      db.listarProductos(),
      db.listarUbicaciones(),
      db.listarMovimientos(),
    ]);
    render();
    return true;
  } catch (err) {
    if (err.status !== 401) toast(err.message);
    return false;
  }
}

// Botón "Actualizar": vuelve a pedir todo al servidor para ver cambios de otros dispositivos.
const btnRefrescar = $('#btn-refrescar');
btnRefrescar.addEventListener('click', async () => {
  if (btnRefrescar.classList.contains('girando')) return;
  btnRefrescar.classList.add('girando');
  const ok = await cargar();
  btnRefrescar.classList.remove('girando');
  if (ok) toast('Datos actualizados.');
});

// ---------- Navegación ----------

const TITULOS = { productos: 'Inventario', movimientos: 'Movimientos', ubicaciones: 'Ubicaciones' };

function irA(vista) {
  estado.vista = vista;
  for (const v of Object.keys(TITULOS)) $(`#vista-${v}`).hidden = v !== vista;
  document.querySelectorAll('.tabs [data-vista]').forEach((b) => b.classList.toggle('activa', b.dataset.vista === vista));
  el.titulo.textContent = TITULOS[vista];
  el.nuevo.hidden = vista !== 'productos';
  el.exportar.hidden = vista === 'ubicaciones';
  window.scrollTo(0, 0);
  render();
}

document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-vista]');
  if (b) irA(b.dataset.vista);
});

function render() {
  if (estado.vista === 'productos') renderProductos();
  else if (estado.vista === 'movimientos') renderMovimientos();
  else renderUbicaciones();
}

// ---------- Productos ----------

function renderProductos() {
  // filtro de ubicación (conservar selección si sigue existiendo)
  const filtro = el.filtroUbic.value;
  el.filtroUbic.innerHTML =
    '<option value="">Todas las ubicaciones</option>' +
    (estado.ubicaciones.length ? '<option value="-">Sin ubicación</option>' : '') +
    estado.ubicaciones.map((u) => `<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join('');
  el.filtroUbic.value = [...el.filtroUbic.options].some((o) => o.value === filtro) ? filtro : '';
  el.filtroUbic.hidden = !estado.ubicaciones.length;

  const q = norm(el.buscar.value);
  const f = el.filtroUbic.value;
  const visibles = estado.productos.filter(
    (p) =>
      (!q || norm(p.nombre).includes(q)) &&
      (!f || (f === '-' ? !p.ubicacionId : p.ubicacionId === f)),
  );

  el.lista.innerHTML = visibles
    .map((p) => {
      const ubic = nombreUbic(p.ubicacionId);
      return `
      <li class="item${p.cantidad === 0 ? ' agotado' : ''}" data-id="${esc(p.id)}">
        <button class="item-info" type="button" data-accion="editar">
          <span class="item-nombre">${esc(p.nombre)}</span>
          ${ubic ? `<span class="item-ubic">${esc(ubic)}</span>` : ''}
        </button>
        <div class="stepper">
          <button type="button" class="salida" data-accion="salida" aria-label="Registrar salida">−</button>
          <span class="item-cant">${p.cantidad}</span>
          <button type="button" class="entrada" data-accion="entrada" aria-label="Registrar entrada">+</button>
        </div>
      </li>`;
    })
    .join('');

  el.vacio.hidden = visibles.length > 0;
  el.vacio.textContent = estado.productos.length ? 'Sin resultados.' : 'Aún no hay productos. Toca + para agregar el primero.';

  const unidades = estado.productos.reduce((s, p) => s + p.cantidad, 0);
  el.resumen.textContent = `${estado.productos.length} productos · ${unidades} unidades`;
}

el.buscar.addEventListener('input', renderProductos);
el.filtroUbic.addEventListener('change', renderProductos);

el.lista.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-accion]');
  if (!btn) return;
  const p = estado.productos.find((x) => x.id === btn.closest('.item').dataset.id);
  if (!p) return;
  if (btn.dataset.accion === 'editar') abrirProducto(p);
  else abrirMovimiento(p, btn.dataset.accion);
});

// ---------- Movimientos (lista) ----------

function renderMovimientos() {
  const q = norm(el.buscarMov.value);
  const tipo = document.querySelector('input[name="filtro-tipo"]:checked').value;
  el.filtroMotivo.hidden = tipo !== 'salida';
  const motivo = tipo === 'salida' ? el.filtroMotivo.value : '';
  const visibles = estado.movimientos.filter(
    (m) =>
      (!tipo || m.tipo === tipo) &&
      (!motivo || m.motivo === motivo) &&
      (!q || norm(m.productoNombre).includes(q) || norm(m.nota).includes(q) || norm(m.motivo).includes(q)),
  );

  el.movs.innerHTML = visibles.map((m) => htmlMovimiento(m)).join('');
  el.movsVacio.hidden = visibles.length > 0;
  el.movsVacio.textContent = estado.movimientos.length
    ? 'Sin resultados.'
    : 'Aún no hay movimientos. Usa los botones − / + de cada producto.';

  const sumar = (t) => estado.movimientos.filter((m) => m.tipo === t).reduce((s, m) => s + m.cantidad, 0);
  el.resumen.textContent = `${sumar('entrada')} unidades entraron · ${sumar('salida')} salieron`;
}

function htmlMovimiento(m, { conProducto = true } = {}) {
  const signo = m.tipo === 'entrada' ? '+' : '−';
  return `
    <li class="mov ${m.tipo}">
      <div class="mov-info">
        ${conProducto ? `<span class="item-nombre">${esc(m.productoNombre)}</span>` : ''}
        <span class="mov-meta">${m.tipo === 'entrada' ? 'Entrada' : 'Salida'} · ${fecha(m.fecha)}${
          m.usuarioNombre ? ` · ${esc(m.usuarioNombre)}` : ''
        }</span>
        ${m.motivo ? `<span class="mov-motivo">${esc(m.motivo)}</span>` : ''}
        ${m.nota ? `<span class="mov-nota">${esc(m.nota)}</span>` : ''}
      </div>
      <div class="mov-num">
        <strong>${signo}${m.cantidad}</strong>
        <span>Saldo ${m.saldo}</span>
      </div>
    </li>`;
}

el.buscarMov.addEventListener('input', renderMovimientos);
el.filtroMotivo.addEventListener('change', renderMovimientos);
document.querySelectorAll('input[name="filtro-tipo"]').forEach((r) => r.addEventListener('change', renderMovimientos));

// ---------- Ubicaciones ----------

function renderUbicaciones() {
  const usos = new Map();
  for (const p of estado.productos) if (p.ubicacionId) usos.set(p.ubicacionId, (usos.get(p.ubicacionId) ?? 0) + 1);

  el.ubics.innerHTML = estado.ubicaciones
    .map((u) => {
      const n = usos.get(u.id) ?? 0;
      return `
      <li class="item" data-id="${esc(u.id)}">
        <div class="item-info">
          <span class="item-nombre">${esc(u.nombre)}</span>
          <span class="mov-meta">${n} producto${n === 1 ? '' : 's'}</span>
        </div>
        <div class="row ubic-acciones">
          <button type="button" class="ghost" data-accion="renombrar">Renombrar</button>
          <button type="button" class="danger" data-accion="borrar">Borrar</button>
        </div>
      </li>`;
    })
    .join('');
  el.ubicsVacio.hidden = estado.ubicaciones.length > 0;
  el.resumen.textContent = `${estado.ubicaciones.length} ubicaciones`;
}

el.formUbic.addEventListener('submit', (e) => {
  e.preventDefault();
  ocupado(el.formUbic, async () => {
    try {
      await db.guardarUbicacion({ nombre: el.nuevaUbic.value });
      el.nuevaUbic.value = '';
      mostrarError(el.ubicError, null);
      await cargar();
    } catch (err) {
      mostrarError(el.ubicError, err.message);
    }
  });
});
el.nuevaUbic.addEventListener('input', () => mostrarError(el.ubicError, null));

el.ubics.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-accion]');
  if (!btn) return;
  const u = estado.ubicaciones.find((x) => x.id === btn.closest('.item').dataset.id);
  if (!u) return;
  try {
    if (btn.dataset.accion === 'renombrar') {
      const nombre = prompt('Nuevo nombre de la ubicación:', u.nombre);
      if (nombre == null || nombre.trim() === u.nombre) return;
      await db.guardarUbicacion({ id: u.id, nombre });
    } else {
      const n = estado.productos.filter((p) => p.ubicacionId === u.id).length;
      if (n) {
        return mostrarError(
          el.ubicError,
          `No se puede borrar "${u.nombre}": ${n} producto${n === 1 ? ' la usa' : 's la usan'}. Muévelos a otra ubicación primero.`,
        );
      }
      if (!confirm(`¿Borrar la ubicación "${u.nombre}"?`)) return;
      await db.borrarUbicacion(u.id);
    }
    mostrarError(el.ubicError, null);
    await cargar();
  } catch (err) {
    mostrarError(el.ubicError, err.message);
  }
});

// ---------- Diálogos: comunes ----------

document.querySelectorAll('dialog [data-cerrar]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));

// Botones − / + de los campos numéricos
document.addEventListener('click', (e) => {
  const paso = e.target.closest('[data-paso]');
  if (!paso) return;
  const input = document.getElementById(paso.dataset.para);
  input.value = Math.max(Number(input.min) || 0, entero(input) + Number(paso.dataset.paso));
  input.dispatchEvent(new Event('input'));
});

// ---------- Diálogo: producto ----------

async function abrirProducto(p = null) {
  estado.editandoId = p?.id ?? null;
  el.prodTitulo.textContent = p ? 'Editar producto' : 'Nuevo producto';
  el.nombre.value = p?.nombre ?? '';
  el.nombre.classList.remove('error');

  // Al crear con un filtro de ubicación activo, proponer esa ubicación.
  const filtro = el.filtroUbic.value;
  llenarSelectUbicacion(p ? (p.ubicacionId ?? '') : filtro && filtro !== '-' ? filtro : '');
  cerrarUbicInline();

  el.bloqueInicial.hidden = !!p;
  el.cantidadInicial.value = 1;
  el.bloqueStock.hidden = !p;
  el.borrar.hidden = !p;
  mostrarError(el.prodError, null);
  limpiarOcr();

  if (p) {
    el.stockActual.textContent = p.cantidad;
    el.historial.innerHTML = '<li class="hint">Cargando…</li>';
    db.listarMovimientos(p.id, 8)
      .then((movs) => {
        el.historial.innerHTML = movs.length
          ? movs.map((m) => htmlMovimiento(m, { conProducto: false })).join('')
          : '<li class="hint">Sin movimientos.</li>';
      })
      .catch((err) => (el.historial.innerHTML = `<li class="hint">${esc(err.message)}</li>`));
  }
  el.dlgProd.showModal();
  if (!p) precargarOcr();
}

el.nuevo.addEventListener('click', () => abrirProducto());

// ---------- Select de ubicación con opción "Agregar" ----------

const NUEVA_UBIC = '__nueva__';
let ubicPrevia = '';

function llenarSelectUbicacion(valor) {
  el.ubicacion.innerHTML =
    '<option value="" disabled>Selecciona una ubicación…</option>' +
    estado.ubicaciones.map((u) => `<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join('') +
    `<option value="${NUEVA_UBIC}">＋ Agregar ubicación…</option>`;
  el.ubicacion.value = valor;
  ubicPrevia = el.ubicacion.value;
}

function cerrarUbicInline() {
  el.ubicInline.hidden = true;
  el.ubicInlineNombre.value = '';
  mostrarError(el.ubicInlineError, null);
}

el.ubicacion.addEventListener('change', () => {
  el.ubicacion.classList.remove('error');
  mostrarError(el.prodError, null);
  if (el.ubicacion.value !== NUEVA_UBIC) {
    ubicPrevia = el.ubicacion.value;
    return cerrarUbicInline();
  }
  el.ubicacion.value = ubicPrevia; // no dejar seleccionada la opción "Agregar"
  el.ubicInline.hidden = false;
  el.ubicInlineNombre.focus();
});

function agregarUbicInline() {
  return ocupado(el.ubicInline, async () => {
  try {
    const u = await db.guardarUbicacion({ nombre: el.ubicInlineNombre.value });
    estado.ubicaciones = await db.listarUbicaciones();
    llenarSelectUbicacion(u.id);
    cerrarUbicInline();
  } catch (err) {
    mostrarError(el.ubicInlineError, err.message);
    el.ubicInlineNombre.focus();
  }
  });
}

$('#ubic-inline-ok').addEventListener('click', agregarUbicInline);
$('#ubic-inline-cancelar').addEventListener('click', cerrarUbicInline);
el.ubicInlineNombre.addEventListener('input', () => mostrarError(el.ubicInlineError, null));
el.ubicInlineNombre.addEventListener('keydown', (e) => {
  // Enter agrega la ubicación en vez de guardar el producto.
  if (e.key === 'Enter') {
    e.preventDefault();
    agregarUbicInline();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    cerrarUbicInline();
  }
});

el.formProd.addEventListener('submit', async (e) => {
  e.preventDefault();
  const nombre = el.nombre.value.trim().replace(/\s+/g, ' ');
  const ubicacionId = el.ubicacion.value && el.ubicacion.value !== NUEVA_UBIC ? el.ubicacion.value : null;

  if (!nombre) {
    el.nombre.classList.add('error');
    el.nombre.focus();
    return;
  }
  if (!ubicacionId) {
    el.ubicacion.classList.add('error');
    el.ubicacion.focus();
    return mostrarError(el.prodError, 'Selecciona la ubicación del producto.');
  }

  ocupado(el.formProd, async () => {
  try {
    if (estado.editandoId) {
      await db.actualizarProducto({ id: estado.editandoId, nombre, ubicacionId });
      el.dlgProd.close();
      return cargar();
    }

    // Si ya existe en la misma ubicación, ofrecer registrar una entrada en vez de duplicar.
    const cantidad = Math.max(0, entero(el.cantidadInicial));
    const dup = estado.productos.find((p) => norm(p.nombre) === norm(nombre) && (p.ubicacionId ?? null) === ubicacionId);
    if (dup) {
      const donde = dup.ubicacionId ? ` en ${nombreUbic(dup.ubicacionId)}` : '';
      if (!confirm(`"${dup.nombre}" ya existe${donde} con ${dup.cantidad}.\n¿Registrar una entrada de ${cantidad}?`)) return;
      if (cantidad > 0) await db.registrarMovimiento({ productoId: dup.id, tipo: 'entrada', cantidad });
    } else {
      await db.crearProducto({ nombre, ubicacionId, cantidadInicial: cantidad });
    }
    el.dlgProd.close();
    cargar();
  } catch (err) {
    mostrarError(el.prodError, err.message);
  }
  });
});

el.nombre.addEventListener('input', () => el.nombre.classList.remove('error'));

el.borrar.addEventListener('click', async () => {
  const p = estado.productos.find((x) => x.id === estado.editandoId);
  if (!p || !confirm(`¿Borrar "${p.nombre}"?\nSu historial de movimientos se conserva.`)) return;
  await ocupado(el.formProd, async () => {
    try {
      await db.borrarProducto(p.id);
      el.dlgProd.close();
      cargar();
    } catch (err) {
      mostrarError(el.prodError, err.message);
    }
  });
});

el.bloqueStock.addEventListener('click', (e) => {
  const b = e.target.closest('[data-mov-desde-form]');
  if (!b) return;
  const p = estado.productos.find((x) => x.id === estado.editandoId);
  el.dlgProd.close();
  if (p) abrirMovimiento(p, b.dataset.movDesdeForm);
});

// ---------- Diálogo: entrada / salida ----------

function abrirMovimiento(p, tipo) {
  estado.movProductoId = p.id;
  el.movProducto.textContent = `${p.nombre} · stock ${p.cantidad}`;
  document.querySelector(`input[name="mov-tipo"][value="${tipo}"]`).checked = true;
  el.movCantidad.value = 1;
  el.movNota.value = '';
  el.movMotivo.value = '';
  mostrarError(el.movError, null);
  actualizarVistaMov();
  el.dlgMov.showModal();
}

function actualizarVistaMov() {
  const p = estado.productos.find((x) => x.id === estado.movProductoId);
  if (!p) return;
  const tipo = document.querySelector('input[name="mov-tipo"]:checked').value;
  const cant = entero(el.movCantidad);
  const saldo = p.cantidad + (tipo === 'entrada' ? cant : -cant);
  el.movTitulo.textContent = tipo === 'entrada' ? 'Registrar entrada' : 'Registrar salida';
  el.dlgMov.dataset.tipo = tipo;
  el.bloqueMotivo.hidden = tipo !== 'salida';
  const notaObligatoria = tipo === 'salida' && el.movMotivo.value === 'Otro';
  el.notaOpt.textContent = notaObligatoria ? '(obligatoria)' : '(opcional)';
  el.movMotivo.classList.remove('error');
  el.movNota.classList.remove('error');
  el.movPreview.textContent = cant > 0 ? `Stock: ${p.cantidad} → ${saldo}` : '';
  el.movPreview.classList.toggle('msg-error', saldo < 0);
  if (saldo < 0) el.movPreview.textContent += ' (stock insuficiente)';
  mostrarError(el.movError, null);
}

el.movCantidad.addEventListener('input', actualizarVistaMov);
el.movMotivo.addEventListener('change', actualizarVistaMov);
el.movNota.addEventListener('input', () => el.movNota.classList.remove('error'));
document.querySelectorAll('input[name="mov-tipo"]').forEach((r) => r.addEventListener('change', actualizarVistaMov));

el.formMov.addEventListener('submit', async (e) => {
  e.preventDefault();
  const tipo = document.querySelector('input[name="mov-tipo"]:checked').value;
  const motivo = tipo === 'salida' ? el.movMotivo.value : null;
  if (tipo === 'salida' && !motivo) {
    el.movMotivo.classList.add('error');
    el.movMotivo.focus();
    return mostrarError(el.movError, 'Selecciona el motivo de la salida.');
  }
  if (motivo === 'Otro' && !el.movNota.value.trim()) {
    el.movNota.classList.add('error');
    el.movNota.focus();
    return mostrarError(el.movError, 'Con el motivo "Otro", escribe una nota explicando la salida.');
  }
  ocupado(el.formMov, async () => {
    try {
      await db.registrarMovimiento({
        productoId: estado.movProductoId,
        tipo,
        cantidad: entero(el.movCantidad),
        motivo,
        nota: el.movNota.value,
      });
      el.dlgMov.close();
      cargar();
    } catch (err) {
      mostrarError(el.movError, err.message);
      // Otro dispositivo pudo cambiar el stock: refrescar para mostrar el valor real.
      if (err.status === 409 || err.status === 404) {
        await cargar();
        const p = estado.productos.find((x) => x.id === estado.movProductoId);
        if (p) el.movProducto.textContent = `${p.nombre} · stock ${p.cantidad}`;
      }
    }
  });
});

// ---------- Cámara + OCR ----------

function limpiarOcr() {
  lineasOcr = [];
  seleccion = [];
  el.chips.innerHTML = '';
  el.ocrEstado.hidden = true;
  el.ocrEstado.classList.remove('error');
}

function estadoOcr(texto, esError = false) {
  el.ocrEstado.hidden = false;
  el.ocrEstado.textContent = texto;
  el.ocrEstado.classList.toggle('error', esError);
}

function renderChips() {
  el.chips.innerHTML = lineasOcr
    .map((l, i) => {
      const orden = seleccion.indexOf(i);
      return `<button type="button" class="chip${orden >= 0 ? ' sel' : ''}" data-i="${i}"${
        orden >= 0 ? ` data-orden="${orden + 1}"` : ''
      }>${esc(l)}</button>`;
    })
    .join('');
}

$('#btn-camara').addEventListener('click', () => el.foto.click());

el.foto.addEventListener('change', async () => {
  const archivo = el.foto.files[0];
  el.foto.value = '';
  if (!archivo) return;

  limpiarOcr();
  estadoOcr('Preparando lector…');
  try {
    lineasOcr = await leerTexto(archivo, (pct) => estadoOcr(`Leyendo texto… ${pct}%`));
    if (!lineasOcr.length) {
      return estadoOcr('No se detectó texto. Acércate más, con buena luz y la etiqueta derecha.', true);
    }
    // Si el nombre está vacío, proponer la línea con el texto más grande.
    if (!el.nombre.value.trim()) {
      seleccion = [0];
      el.nombre.value = lineasOcr[0];
    }
    estadoOcr('Toca las líneas para formar el nombre (en orden):');
    renderChips();
  } catch (err) {
    console.error(err);
    estadoOcr('No se pudo leer el texto. La primera vez se necesita internet para descargar el lector.', true);
  }
});

el.chips.addEventListener('click', (e) => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  const i = Number(chip.dataset.i);
  const pos = seleccion.indexOf(i);
  if (pos >= 0) seleccion.splice(pos, 1);
  else seleccion.push(i);
  el.nombre.value = seleccion.map((j) => lineasOcr[j]).join(' ');
  el.nombre.classList.remove('error');
  renderChips();
});

// ---------- Exportar ----------

function descargarCsv(nombre, filas) {
  const celda = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + filas.map((f) => f.map(celda).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), {
    href: url,
    download: `${nombre}-${new Date().toISOString().slice(0, 10)}.csv`,
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

el.exportar.addEventListener('click', async () => {
  if (estado.vista === 'movimientos') {
    const todos = await db.listarMovimientos(null, 100000);
    if (!todos.length) return alert('No hay movimientos para exportar.');
    descargarCsv('movimientos', [
      ['Fecha', 'Tipo', 'Motivo', 'Producto', 'Cantidad', 'Saldo', 'Nota', 'Usuario'],
      ...todos.map((m) => [fecha(m.fecha), m.tipo, m.motivo, m.productoNombre, m.cantidad, m.saldo, m.nota, m.usuarioNombre]),
    ]);
  } else {
    if (!estado.productos.length) return alert('No hay productos para exportar.');
    descargarCsv('inventario', [
      ['Nombre', 'Cantidad', 'Ubicación', 'Actualizado'],
      ...estado.productos.map((p) => [p.nombre, p.cantidad, nombreUbic(p.ubicacionId), fecha(p.actualizado)]),
    ]);
  }
});

// ---------- Sesión ----------

const acceso = {
  pantalla: $('#pantalla-acceso'),
  form: $('#form-acceso'),
  titulo: $('#acceso-titulo'),
  sub: $('#acceso-sub'),
  campoNombre: $('#campo-nombre'),
  nombre: $('#acceso-nombre'),
  usuario: $('#acceso-usuario'),
  clave: $('#acceso-clave'),
  error: $('#acceso-error'),
  enviar: $('#acceso-enviar'),
};
let modoConfigurar = false;
let usuarioActual = null;

function mostrarPantalla(cual) {
  $('#cargando').hidden = cual !== 'cargando';
  acceso.pantalla.hidden = cual !== 'acceso';
  $('#app').hidden = cual !== 'app';
}

async function mostrarAcceso() {
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  usuarioActual = null;
  mostrarPantalla('cargando');
  try {
    modoConfigurar = !(await db.estadoSistema()).configurado;
  } catch (err) {
    modoConfigurar = false;
    mostrarError(acceso.error, err.message);
  }
  acceso.titulo.textContent = modoConfigurar ? 'Configuración inicial' : 'Iniciar sesión';
  acceso.sub.textContent = modoConfigurar
    ? 'Crea la cuenta de administrador. Luego podrás crear usuarios para tu equipo.'
    : 'Mini Inventario';
  acceso.campoNombre.hidden = !modoConfigurar;
  acceso.enviar.textContent = modoConfigurar ? 'Crear administrador' : 'Entrar';
  acceso.clave.autocomplete = modoConfigurar ? 'new-password' : 'current-password';
  acceso.clave.value = '';
  mostrarPantalla('acceso');
  (modoConfigurar ? acceso.nombre : acceso.usuario).focus();
}

async function entrar(usuario) {
  usuarioActual = usuario;
  const iniciales = usuario.nombre
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
  $('#btn-cuenta').textContent = iniciales || '?';
  $('#btn-cuenta').title = usuario.nombre;
  mostrarPantalla('app');
  irA(estado.vista);
  const [motivos] = await Promise.all([db.motivosSalida(), cargar()]);
  llenarMotivos(motivos);
}

acceso.form.addEventListener('submit', (e) => {
  e.preventDefault();
  mostrarError(acceso.error, null);
  ocupado(acceso.form, async () => {
    try {
      const datos = { usuario: acceso.usuario.value, clave: acceso.clave.value, nombre: acceso.nombre.value };
      const u = modoConfigurar ? await db.configurar(datos) : await db.iniciarSesion(datos);
      acceso.clave.value = '';
      await entrar(u);
    } catch (err) {
      mostrarError(acceso.error, err.message);
    }
  });
});

db.onSesionExpirada(() => {
  mostrarAcceso();
  toast('Tu sesión expiró. Inicia sesión de nuevo.');
});

// Al volver a la app (cambiar de pestaña o de aplicación en el móvil), traer los cambios de otros dispositivos.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && usuarioActual && !document.querySelector('dialog[open]')) cargar();
});

// ---------- Cuenta y usuarios ----------

const cuenta = {
  dlg: $('#dlg-cuenta'),
  formClave: $('#form-clave'),
  claveMsg: $('#clave-msg'),
  seccionUsuarios: $('#seccion-usuarios'),
  listaUsuarios: $('#lista-usuarios'),
  formUsuario: $('#form-usuario'),
  nuMsg: $('#nu-msg'),
};

$('#btn-cuenta').addEventListener('click', () => {
  $('#cuenta-nombre').textContent = usuarioActual.nombre;
  $('#cuenta-detalle').textContent = `@${usuarioActual.usuario} · ${usuarioActual.rol === 'admin' ? 'Administrador' : 'Usuario'}`;
  cuenta.formClave.reset();
  mostrarError(cuenta.claveMsg, null);
  cuenta.formUsuario.reset();
  mostrarError(cuenta.nuMsg, null);
  cuenta.dlg.querySelectorAll('details').forEach((d) => (d.open = false));
  cuenta.seccionUsuarios.hidden = usuarioActual.rol !== 'admin';
  if (usuarioActual.rol === 'admin') cargarUsuarios();
  cuenta.dlg.showModal();
});

$('#btn-salir').addEventListener('click', () => {
  db.cerrarSesion();
  estado.productos = [];
  estado.ubicaciones = [];
  estado.movimientos = [];
  mostrarAcceso();
});

cuenta.formClave.addEventListener('submit', (e) => {
  e.preventDefault();
  ocupado(cuenta.formClave, async () => {
    try {
      await db.cambiarClave($('#clave-actual').value, $('#clave-nueva').value);
      cuenta.formClave.reset();
      cuenta.dlg.close();
      toast('Contraseña actualizada.');
    } catch (err) {
      mostrarError(cuenta.claveMsg, err.message);
    }
  });
});

async function cargarUsuarios() {
  try {
    const usuarios = await db.listarUsuarios();
    cuenta.listaUsuarios.innerHTML = usuarios
      .map(
        (u) => `
        <li data-id="${esc(u.id)}" data-nombre="${esc(u.nombre)}">
          <div class="item-info">
            <span class="item-nombre">${esc(u.nombre)}</span>
            <span class="mov-meta">@${esc(u.usuario)} · ${u.rol === 'admin' ? 'Administrador' : 'Usuario'}</span>
          </div>
          <div class="row ubic-acciones">
            <button type="button" class="ghost" data-accion="clave">Clave</button>
            ${String(u.id) === String(usuarioActual.id) ? '' : '<button type="button" class="danger" data-accion="borrar">Borrar</button>'}
          </div>
        </li>`,
      )
      .join('');
  } catch (err) {
    cuenta.listaUsuarios.innerHTML = `<li class="hint">${esc(err.message)}</li>`;
  }
}

cuenta.listaUsuarios.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-accion]');
  if (!b) return;
  const li = b.closest('li');
  const { id, nombre } = li.dataset;
  try {
    if (b.dataset.accion === 'clave') {
      const clave = prompt(`Nueva contraseña para ${nombre} (mínimo 6 caracteres):`);
      if (!clave) return;
      await db.restablecerClave(id, clave);
      toast(`Contraseña de ${nombre} actualizada.`);
    } else {
      if (!confirm(`¿Borrar el usuario ${nombre}?\nSus movimientos se conservan en el historial.`)) return;
      await db.borrarUsuario(id);
      cargarUsuarios();
    }
  } catch (err) {
    toast(err.message);
  }
});

cuenta.formUsuario.addEventListener('submit', (e) => {
  e.preventDefault();
  mostrarError(cuenta.nuMsg, null);
  ocupado(cuenta.formUsuario, async () => {
    try {
      const u = await db.crearUsuario({
        nombre: $('#nu-nombre').value,
        usuario: $('#nu-usuario').value,
        clave: $('#nu-clave').value,
        rol: $('#nu-rol').value,
      });
      cuenta.formUsuario.reset();
      toast(`Usuario ${u.usuario} creado.`);
      cargarUsuarios();
    } catch (err) {
      mostrarError(cuenta.nuMsg, err.message);
    }
  });
});

// ---------- Arranque ----------

(async () => {
  if (!db.haySesion()) return mostrarAcceso();
  mostrarPantalla('cargando');
  try {
    await entrar(await db.yo());
  } catch (err) {
    if (err.status === 401) return; // onSesionExpirada ya mostró el acceso
    // Sin conexión o servidor dormido: permitir reintentar.
    $('#cargando').innerHTML = `${esc(err.message)}<br><button class="primary" type="button" onclick="location.reload()">Reintentar</button>`;
  }
})();
