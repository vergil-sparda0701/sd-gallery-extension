"""
SD Gallery Extension — Backend
Extrae imágenes generadas por Stable Diffusion y las sirve vía API REST.
Compatible con: A1111 · Forge · reForge

Endpoints:
  GET /gallery/v1/scan?limit=50&offset=0   → { "images": [...] }
  GET /gallery/v1/metadata?path=...        → { "info": "..." }
  DELETE /gallery/v1/image?path=...        → { "status": "ok" }
"""

import os
import time
import asyncio
from pathlib import Path
from PIL import Image
from fastapi import FastAPI
from fastapi.responses import JSONResponse
import modules.scripts as scripts
from modules import script_callbacks, shared, paths


# ── Script (necesario para que SD lo cargue como extensión) ──────────────────

class GalleryScript(scripts.Script):
    def title(self):
        return "SD Gallery"

    def show(self, is_img2img):
        return scripts.AlwaysVisible  # Se carga siempre, sin mostrar UI en el panel

    def ui(self, is_img2img):
        return []


# ── Helpers ──────────────────────────────────────────────────────────────────

def get_output_dirs():
    """Devuelve las carpetas de salida configuradas en SD."""
    dirs = []
    try:
        for attr in ("outdir_txt2img_samples", "outdir_img2img_samples",
                     "outdir_extras_samples", "outdir_samples"):
            val = getattr(shared.opts, attr, None)
            if val and os.path.exists(val):
                dirs.append(val)
    except Exception:
        pass

    # Fallback a rutas por defecto si no se encontró nada
    if not dirs:
        base = getattr(paths, "data_path", os.getcwd())
        for sub in ("outputs/txt2img-images", "outputs/img2img-images"):
            p = os.path.join(base, sub)
            if os.path.exists(p):
                dirs.append(p)

    return list(dict.fromkeys(dirs))  # eliminar duplicados manteniendo orden


def scan_images_sync():
    """Escanea carpetas de salida y devuelve todas las imágenes ordenadas por mtime."""
    found = []
    for folder in get_output_dirs():
        for root, _dirs, files in os.walk(folder):
            for f in files:
                if f.lower().endswith((".png", ".jpg", ".jpeg", ".webp")):
                    fp = os.path.join(root, f)
                    try:
                        st = os.stat(fp)
                        found.append({
                            "path": os.path.abspath(fp),
                            "mtime": st.st_mtime,
                        })
                    except Exception:
                        pass

    found.sort(key=lambda x: x["mtime"], reverse=True)
    return found


def read_png_metadata_sync(path: str) -> str:
    """Extrae el campo 'parameters' (metadatos de generación) de la imagen."""
    try:
        with Image.open(path) as img:
            return (
                img.info.get("parameters")
                or img.info.get("Description")
                or ""
            )
    except Exception:
        return ""


def validate_path_in_outputs(path: str) -> bool:
    """Asegura que el path solicitado pertenezca a la carpeta de outputs (mitiga path traversal)."""
    try:
        path_abs = os.path.abspath(path)
        valid_dirs = [os.path.abspath(v) for v in get_output_dirs()]
        for v in valid_dirs:
            try:
                if os.path.commonpath([path_abs, v]) == v:
                    return True
            except ValueError:
                pass  # Differing drives
        return False
    except Exception:
        return False


# ── API REST ──────────────────────────────────────────────────────────────────

def on_app_started(_demo, app: FastAPI):

    @app.get("/gallery/v1/scan")
    async def api_scan(limit: int = 50, offset: int = 0):
        """
        Devuelve imágenes paginadas pero SIN extraer metadatos pesados (lazy mode).
        """
        try:
            loop = asyncio.get_running_loop()
            all_files = await loop.run_in_executor(None, scan_images_sync)
            
            files_slice = all_files[offset:offset+limit]
            results = []
            
            for f in files_slice:
                results.append({
                    "src":   f"/file={f['path']}",
                    "ts":    time.strftime(
                        "%Y-%m-%d %H:%M:%S",
                        time.localtime(f["mtime"])
                    ),
                    "mtime": f["mtime"],
                    "info":  "",  # Se carga posteriormente de manera perezosa
                    "raw_path": getattr(f.get("path"), "replace", lambda x, y: f["path"])("\\", "/") if "\\" in f["path"] else f["path"] # ensure mostly agnostic raw path representation just in case
                })
                # raw_path in JS will help us request the metadata
                results[-1]["raw_path"] = f["path"]
                
            return JSONResponse(content={"images": results, "total": len(all_files)})
        except Exception as e:
            return JSONResponse(
                content={"error": str(e), "images": []},
                status_code=500
            )

    @app.get("/gallery/v1/metadata")
    async def api_metadata(path: str):
        """Lee los parámetros exif asincrónicamente solo cuando se solicita."""
        if not validate_path_in_outputs(path):
            return JSONResponse(status_code=403, content={"error": "Access denied"})
            
        try:
            loop = asyncio.get_running_loop()
            info = await loop.run_in_executor(None, read_png_metadata_sync, path)
            return JSONResponse(content={"info": info})
        except Exception as e:
            return JSONResponse(status_code=500, content={"error": str(e)})

    @app.delete("/gallery/v1/image")
    async def api_delete_image(path: str):
        """Elimina físicamente una imagen tras comprobar permisos visuales."""
        if not validate_path_in_outputs(path):
            return JSONResponse(status_code=403, content={"error": "Access denied"})

        try:
            loop = asyncio.get_running_loop()
            # Encerramos en otra función sincrona miniatura para el executor
            def do_remove():
                if os.path.exists(path):
                    os.remove(path)
                    
            await loop.run_in_executor(None, do_remove)
            return JSONResponse(content={"status": "ok"})
        except Exception as e:
            return JSONResponse(status_code=500, content={"error": str(e)})


    @app.get("/gallery/v1/ping")
    async def api_ping():
        """Health-check."""
        return JSONResponse(content={"status": "ok", "version": "1.1.0"})


script_callbacks.on_app_started(on_app_started)
