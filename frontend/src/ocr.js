import { createWorker } from 'tesseract.js';

// El OCR corre en el propio dispositivo. La primera vez descarga el modelo
// de idioma (español + inglés); luego queda en caché y funciona sin internet.
let workerPromise = null;
let reportarProgreso = null;

function obtenerWorker() {
  workerPromise ??= createWorker(['spa', 'eng'], 1, {
    logger: (m) => {
      if (m.status === 'recognizing text') reportarProgreso?.(Math.round(m.progress * 100));
    },
  }).catch((err) => {
    workerPromise = null; // permitir reintentar (p. ej. sin conexión la primera vez)
    throw err;
  });
  return workerPromise;
}

/** Empieza a cargar el motor en segundo plano para que la primera lectura sea más rápida. */
export function precargarOcr() {
  obtenerWorker().catch(() => {});
}

/** Reduce la foto a un tamaño manejable: más rápido y con igual precisión. */
async function prepararImagen(archivo) {
  const bmp = await createImageBitmap(archivo);
  const max = 1600;
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bmp.width * k);
  canvas.height = Math.round(bmp.height * k);
  canvas.getContext('2d').drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close?.();
  return canvas;
}

function limpiar(texto) {
  return texto
    .replace(/[^\p{L}\p{N}\s.,\-/%&+()'"]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lee el texto de una foto y devuelve las líneas candidatas a nombre,
 * ordenadas de texto más grande a más pequeño (el nombre de un producto
 * suele ser lo más grande de la etiqueta).
 */
export async function leerTexto(archivo, onProgreso) {
  const [worker, imagen] = await Promise.all([obtenerWorker(), prepararImagen(archivo)]);
  reportarProgreso = onProgreso;
  try {
    const { data } = await worker.recognize(imagen, {}, { text: true, blocks: true });

    const lineas = (data.blocks ?? [])
      .flatMap((b) => b.paragraphs)
      .flatMap((p) => p.lines)
      .map((l) => ({ texto: limpiar(l.text), alto: l.bbox.y1 - l.bbox.y0, conf: l.confidence }))
      .filter((l) => l.conf >= 35 && l.texto.replace(/[^\p{L}\p{N}]/gu, '').length >= 2);

    const vistos = new Set();
    return lineas
      .sort((a, b) => b.alto - a.alto)
      .filter((l) => {
        const k = l.texto.toLowerCase();
        return !vistos.has(k) && vistos.add(k);
      })
      .slice(0, 12)
      .map((l) => l.texto);
  } finally {
    reportarProgreso = null;
  }
}
