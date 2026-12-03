"""Baja las fotos del catálogo de Goldhour (Supabase) a goldhour-web/public/fotos y escribe el manifiesto."""
import json
import re
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent


def leer_env(nombre):
    for linea in (RAIZ / ".env").read_text(encoding="utf-8").splitlines():
        if linea.startswith(nombre + "="):
            return linea.split("=", 1)[1].strip()
    raise SystemExit(f"Falta {nombre} en .env")


URL = leer_env("PUBLIC_SUPABASE_URL")
KEY = leer_env("PUBLIC_SUPABASE_KEY")
PREFIJO = f"{URL}/storage/v1/object/public/fotos/"
DESTINO = RAIZ / "public" / "fotos"


def pedir(url, reintentos=4):
    for intento in range(reintentos):
        try:
            req = urllib.request.Request(url, headers={"apikey": KEY, "User-Agent": "goldhour-build"})
            with urllib.request.urlopen(req, timeout=45) as r:
                return r.read()
        except Exception as error:  # reintento explícito; si agota, se informa
            if intento == reintentos - 1:
                raise RuntimeError(f"{url}: {error}") from error
            time.sleep(1.5 * (intento + 1))


def bajar(ruta):
    destino = DESTINO / ruta
    if destino.exists() and destino.stat().st_size > 0:
        return ruta, "ya"
    datos = pedir(PREFIJO + ruta)
    destino.parent.mkdir(parents=True, exist_ok=True)
    destino.write_bytes(datos)
    return ruta, "ok"


def main():
    filas = json.loads(pedir(f"{URL}/rest/v1/perfumes?select=foto_url&foto_url=not.is.null&limit=1000"))
    rutas = sorted({f["foto_url"][len(PREFIJO):] for f in filas if f["foto_url"].startswith(PREFIJO)})
    print("fotos a bajar:", len(rutas))
    fallos = []
    hechas = 0
    with ThreadPoolExecutor(max_workers=8) as pool:
        futuros = {pool.submit(bajar, r): r for r in rutas}
        for fut, ruta in futuros.items():
            try:
                fut.result()
                hechas += 1
            except Exception as error:
                fallos.append((ruta, str(error)))
    print("bajadas:", hechas, "fallos:", len(fallos))
    for ruta, error in fallos[:10]:
        print("  FALLO", ruta, error)
    buenas = sorted(r for r in rutas if (DESTINO / r).exists() and (DESTINO / r).stat().st_size > 0)
    manifiesto = RAIZ / "src" / "data" / "fotos-locales.json"
    manifiesto.write_text(json.dumps(buenas, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")
    total = sum((DESTINO / r).stat().st_size for r in buenas)
    print("manifiesto:", len(buenas), "fotos,", round(total / 1e6, 1), "MB")
    sys.exit(1 if fallos else 0)


if __name__ == "__main__":
    main()
