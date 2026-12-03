// Supabase con la clave publicable; los permisos los decide RLS
import fotosLocales from '../data/fotos-locales.json';

export const SUPABASE_URL = import.meta.env.PUBLIC_SUPABASE_URL as string | undefined;
export const SUPABASE_KEY = import.meta.env.PUBLIC_SUPABASE_KEY as string | undefined;

export class SupabaseNoConfigurado extends Error {}

export function config() {
  if (!SUPABASE_URL || !SUPABASE_KEY) {
    throw new SupabaseNoConfigurado('Faltan PUBLIC_SUPABASE_URL o PUBLIC_SUPABASE_KEY en el .env');
  }
  return { url: SUPABASE_URL, key: SUPABASE_KEY };
}

export type Estado = 'disponible' | 'encargo' | 'agotado';
export interface PerfumeCatalogo {
  id: string;
  slug: string;
  nombre: string;
  categoria: 'Caballero' | 'Dama' | 'Unisex';
  precio_usd: number;
  familia: string | null;
  notas: string | null;
  estado: Estado;
  destacado: boolean;
  foto_url: string | null;
}

export const ESTADOS: Record<Estado, string> = {
  disponible: 'Disponible',
  encargo: 'Por encargo · llega en 3 a 5 días',
  agotado: 'Agotado',
};

/** Catálogo compartido: se pide una vez (y otra solo si falló). Lanza error si falla. */
let pedido: Promise<PerfumeCatalogo[]> | null = null;
export function leerCatalogo(): Promise<PerfumeCatalogo[]> {
  pedido ??= pedirCatalogo().catch((error) => { pedido = null; throw error; });
  return pedido;
}

const CLAVE_CACHE = 'gh:catalogo:v2';
const VIGENCIA_MS = 10 * 60 * 1000;

interface CopiaCatalogo { t: number; datos: PerfumeCatalogo[] }

function leerCopia(): CopiaCatalogo | null {
  try {
    const crudo = localStorage.getItem(CLAVE_CACHE);
    return crudo ? (JSON.parse(crudo) as CopiaCatalogo) : null;
  } catch {
    return null; // almacenamiento bloqueado o copia dañada: se pide de nuevo
  }
}

function guardarCopia(datos: PerfumeCatalogo[]) {
  try {
    localStorage.setItem(CLAVE_CACHE, JSON.stringify({ t: Date.now(), datos }));
  } catch {
    // sin espacio o bloqueado: la web funciona igual, solo sin caché
  }
}

/**
 * Las fotos del catálogo ya están copiadas en /fotos/ (archivos estáticos del CDN de Vercel, rápidos en Venezuela).
 * Las fotos nuevas subidas desde el panel siguen viniendo de Supabase hasta la próxima copia (scripts/bajar-fotos.py).
 */
const FOTOS_LOCALES = new Set<string>(fotosLocales);
function enrutarFotos(perfumes: PerfumeCatalogo[], urlSupabase: string): PerfumeCatalogo[] {
  const prefijo = `${urlSupabase}/storage/v1/object/public/fotos/`;
  return perfumes.map((p) => {
    const ruta = p.foto_url?.startsWith(prefijo) ? p.foto_url.slice(prefijo.length) : null;
    return ruta && FOTOS_LOCALES.has(ruta) ? { ...p, foto_url: `/fotos/${ruta}` } : p;
  });
}

async function pedirCatalogo(): Promise<PerfumeCatalogo[]> {
  const copia = leerCopia();
  if (copia && Date.now() - copia.t < VIGENCIA_MS) return copia.datos;

  const { url, key } = config();
  const campos = 'id,slug,nombre,categoria,precio_usd,familia,notas,estado,destacado,foto_url';
  try {
    const res = await fetch(`${url}/rest/v1/perfumes?select=${campos}&order=destacado.desc,nombre.asc`, {
      headers: { apikey: key },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`El catálogo respondió ${res.status}`);
    const datos = enrutarFotos(await res.json() as PerfumeCatalogo[], url);
    guardarCopia(datos);
    return datos;
  } catch (error) {
    // Supabase lento o caído: se muestra la última copia si existe, y se avisa en consola
    if (copia) {
      console.warn('Catálogo en vivo no disponible, se usa la última copia guardada:', error);
      return copia.datos;
    }
    throw error;
  }
}

/** Foto con un reintento; si sigue fallando, avisa para poner la placa de la marca. */
export function cargarFoto(img: HTMLImageElement, src: string, alFallar: () => void) {
  let reintento = false;
  img.addEventListener('error', () => {
    if (!reintento) {
      reintento = true;
      img.src = `${src}${src.includes('?') ? '&' : '?'}r=1`;
    } else {
      alFallar();
    }
  });
  img.src = src;
}

/** Descripción como en Kyte */
export function descripcion(p: Pick<PerfumeCatalogo, 'familia' | 'notas'>) {
  return [
    'Perfume 100% original y sellado de fábrica.',
    p.familia && `Familia olfativa: ${p.familia}.`,
    p.notas && `Notas principales: ${p.notas}.`,
  ].filter(Boolean).join(' ');
}
