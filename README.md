# SD Gallery Extension

Extensión independiente de galería para **Stable Diffusion WebUI** (A1111, Forge, reForge).

Extraída y adaptada del módulo de Galería de la extensión [Mobile UI (Antigravity)](https://github.com/Antigravity-SD/mobile-ui-extension).

---

## ✨ Características

- **Botón flotante** 🖼️ en la esquina inferior derecha — abre un panel lateral con la galería
- **Grid 2 columnas** con carga lazy de imágenes
- **Lightbox** con navegación `←` `→` (teclado y botones), zoom fullscreen al clic
- **Metadata completa**: prompt, negative prompt, modelo, steps, CFG, seed, resolución
- **Copiar parámetros** al portapapeles con un clic
- **Descargar** imágenes directamente desde el lightbox
- **Escaneo del servidor**: lee las carpetas `outputs/` configuradas en SD
- **Caché local** (IndexedDB) — la galería carga instantáneamente en aperturas posteriores
- Cierre con `Escape`, navegación con `←` `→`

---

## 📁 Estructura

```
sd-gallery-extension/
├── scripts/
│   └── gallery_extension.py   ← Backend (API REST, escaneo de imágenes)
├── javascript/
│   └── sd_gallery.js          ← Frontend (UI, galería, lightbox)
└── README.md
```

---

## 🚀 Instalación

### Opción A — Desde la interfaz de SD WebUI

1. Abre **Extensions → Install from URL**
2. Pega la URL de este repositorio y haz clic en **Install**
3. Reinicia SD WebUI

### Opción B — Manual

1. Copia esta carpeta dentro de `stable-diffusion-webui/extensions/`
   ```
   extensions/
   └── sd-gallery-extension/
       ├── scripts/
       ├── javascript/
       └── README.md
   ```
2. Reinicia SD WebUI

---

## 🔌 API

El backend registra estos endpoints en la app FastAPI de SD:

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/gallery/v1/scan?limit=150` | Devuelve las imágenes más recientes |
| `GET` | `/gallery/v1/ping` | Health-check |

### Respuesta de `/gallery/v1/scan`

```json
{
  "images": [
    {
      "src":   "/file=/ruta/absoluta/imagen.png",
      "ts":    "2025-04-07 13:45:00",
      "mtime": 1712499900.0,
      "info":  "prompt...\nNegative prompt: ...\nSteps: 20, ..."
    }
  ]
}
```

---

## ⚙️ Compatibilidad

| Backend | Estado |
|---------|--------|
| AUTOMATIC1111 (a1111) | ✅ |
| SD WebUI Forge | ✅ |
| SD WebUI reForge | ✅ |

---

## 📄 Créditos

Módulo de galería extraído y adaptado de:
**Mobile UI Extension** por [Antigravity-SD](https://github.com/Antigravity-SD)
