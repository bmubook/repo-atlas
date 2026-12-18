<div align="center">

[English](./README.md) · [العربية](./README.ar.md) · [Français](./README.fr.md) · **Español**

# RepoAtlas

**Cerebro de portafolio multi-repositorio y de herramientas de IA sin RAG, impulsado por SubQ Savant 1.4 (ventana de contexto de `4,194,304` tokens + Prompt Caching).**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20.0.0-brightgreen.svg)](https://nodejs.org/)
[![Dependencies: Zero](https://img.shields.io/badge/dependencies-0-success.svg)](#inicio-rápido-principiantes-y-desarrolladores)
[![BuiltWithSavant](https://img.shields.io/badge/%23BuiltWithSavant-SubQ%20Savant%201.4-4f6bff.svg)](https://console.subq.ai/api-keys)
[![Live Web Demo](https://img.shields.io/badge/Live%20Web%20Demo-GitHub%20Pages-16a34a.svg)](https://bmubook.github.io/repo-atlas/)

> **Pruébalo en tu navegador ahora mismo (sin instalar nada):** **[https://bmubook.github.io/repo-atlas/](https://bmubook.github.io/repo-atlas/)** — Explorador instantáneo sin clave API (benchmark 3.82M + demo de 5 repos + mapa SVG + parches) **y** ejecución BYOK en vivo (CORS directo a `api.subq.ai`) para **SubQ Savant 1.4** y **Snap 1.3**.

*Descubre todos tus proyectos creados con IA en discos locales y GitHub, empaquétalos de una sola vez en una ventana de 4 millones de tokens sin fragmentación RAG ni bases vectoriales, y audita madurez, duplicados, arquitectura, fallos de seguridad y plantillas reutilizables.*

</div>

---

## Recorrido visual

| Tablero de portafolio y telemetría en vivo | Mapa interactivo de arquitectura entre repositorios |
|---|---|
| ![Tablero de portafolio](./docs/screenshots/portfolio-board.png) | ![Mapa de arquitectura](./docs/screenshots/architecture-map.png) |

| Auditoría profunda línea por línea (Deep X-Ray) | Exportador de plantillas y Prompt Cache |
|---|---|
| ![Auditoría profunda](./docs/screenshots/deep-audit.png) | ![Plantillas reutilizables](./docs/screenshots/reusable-templates.png) |

---

## ¿Por qué RepoAtlas?

Los desarrolladores que trabajan con **Antigravity**, **Claude Code**, **Cursor**, **VS Code**, **Windsurf** u **OpenCode** acumulan decenas de carpetas locales y repositorios de GitHub: prototipos sin terminar, apps listas para producción, copias antiguas duplicadas y proyectos abandonados que aún guardan utilidades valiosas.

Las herramientas RAG tradicionales fragmentan el código y pierden la visión global: no detectan cuando un frontend llama a `/api/v2/metrics` mientras el backend sirve `/api/v1/metrics`, ni cuando un repositorio antiguo ya implementa el verificador HMAC que un servicio activo marca como `TODO`. **RepoAtlas elimina por completo el RAG** enviando tu portafolio entero a **SubQ Savant 1.4** (dividiendo automáticamente carteras de `5M–7M+` tokens en lotes `≤ 3.5M`) a un costo ~30× menor que modelos de clase Sonnet.

---

## Cómo usa SubQ Savant 1.4 y Benchmark verificado en vivo

- **Integración directa sin SDK (`src/savant.js`):** Envía peticiones SSE compatibles con OpenAI directamente a `https://api.subq.ai/v1/chat/completions` (`model: "subq-savant-1.4"`) con nivel de razonamiento configurable (`low` / `high`) y telemetría por fase (`Clone / Pack / Savant`).
- **Empaquetado XML sin RAG (`src/packer.js`):** Serializa los repositorios en bloques `<portfolio>` / `<project>` / `<file>` con cálculo BPE exacto, asignación justa, ocultación local de secretos y división automática `≤ 3.5M`.
- **Prompt Caching (`$0.01 / 1M` en caché frente a `$0.10 / 1M`):** Mantiene tus repositorios cargados en caché para cambiar entre las 4 lentes de auditoría o hacer consultas de seguimiento por menos de un centavo.

### Benchmark real verificado (15 repositorios de GitHub)

| Métrica | Resultado verificado en vivo |
|---|---|
| **Alcance del portafolio** | `15` repositorios GitHub · `1,990` archivos · `0` RAG / `0` bases vectoriales |
| **Tokens procesados** | `5,703,045` Prompt tokens + `36,038` Output tokens |
| **Costo real** | **`$0.5883`** (~`30×` más barato que Sonnet ≈ `$17.65`) |
| **Protección local** | **`34` secretos** redactados localmente antes de salir del equipo |
| **Acierto de Prompt Cache** | **`794,496` tokens** por **`$0.008658`** (`< 1¢`) |
| **Total en SubQ Console** | **`42,413,633` tokens (`subq-savant-1.4`) + `281,643` tokens (`subq-snap-1.3`)** en un solo día (18 dic 2026) — más de **`100M+`** en total del 15 al 18 dic |

![Uso verificado en SubQ Console (Savant 1.4 + Snap 1.3)](./docs/screenshots/subq-usage.jpg)

### Benchmark de precisión reproducible (`3.82M` sin RAG frente a BM25 RAG, Repo Único y Claude / GPT / Gemini)

Evaluado en **16 repositorios (`1,603` archivos, `3,815,597` tokens reales de Savant 1.4 en 1 pasada, `0` archivos truncados, `17` secretos ocultados localmente)** sobre **12 fallos entre repositorios** + **4 controles limpios** ([metodología](./benchmarks/README.md) · [recibo completo](./benchmarks/results/latest.json)):

![Benchmark de precisión entre repositorios RepoAtlas](./docs/screenshots/benchmark-comparison.svg)

| Sistema / Modelo | Contexto máx. | Portafolio `3.82M` en 1 pasada | Detección | Falsos positivos | `file:line` exactos | Costo (USD) |
|---|---:|---:|---:|---:|---:|---:|
| **RepoAtlas Zero-RAG (`subq-savant-1.4`)** | **`4,194,304`** | **Aceptado (`3,815,597` tok)** | **`11 / 12` (`91.7%`)** | **`1 / 4`** (`91.7%` prec.) | **`52 / 52` (`100%`)** | **`$0.3974`** (`30×` más barato) |
| BM25 Top-12 RAG (`subq-savant-1.4`) | `4,194,304` | — (4 llamadas, `52,760` tok) | `0 / 12` (`0.0%`) | `2 / 4` | `31 / 31` (`100%`) | `$0.0104` |
| Aislamiento por repo (`subq-savant-1.4`) | `4,194,304` | — (8 llamadas, `13,247` tok) | `1 / 12` (`8.3%`) | `4 / 4` (`20.0%` prec.) | `52 / 52` (`100%`) | `$0.0199` |
| **Anthropic Claude Sonnet 5.5** *(OpenRouter)* | `1,000,000` | **Rechazado `HTTP 400`** | `0 / 12` (`0.0%` RAG) | `3 / 4` | `23 / 23` (`100%`) | `$0.2787` (RAG) |
| **OpenAI GPT-5.6 Terra** *(OpenRouter)* | `1,050,000` | **Rechazado `HTTP 400`** | `0 / 12` (`0.0%` RAG) | `0 / 4` | `9 / 9` (`100%`) | `$0.1601` (RAG) |
| **Google Gemini 4 Neon** *(OpenRouter)* | `1,048,576` | **Rechazado `HTTP 400`** | `0 / 12` (`0.0%` RAG) | `0 / 4` | `36 / 36` (`100%`) | `$0.6031` (RAG) |

- **Impacto costo-eficiencia (`3.82M` completo frente a RAG frontera):** Los tres modelos combinados (**Claude Sonnet 5.5 + GPT-5.6 Terra + Gemini 4 Neon**) gastaron **`$1.0419`** en pequeños fragmentos RAG (`49K–80K` tokens) detectando **`0 / 12`** fallos — **Gemini 4 Neon** solo costó **`$0.6031`** por `63,818` tokens. **RepoAtlas + SubQ Savant 1.4** procesó **`3,815,597` tokens (~`60×` más contexto)** en 1 pasada, detectó **`11 / 12` (`91.7%`)** con **`52 / 52` (`100%`)** citas verificadas en disco por **`$0.3974`** (**`34.1%` más barato en gasto total que Gemini RAG solo y `90.7×` más económico por 1M de tokens de entrada**).
- **Equivalente en dólares reales sobre estos mismos tokens** *(tarifas oficiales en OpenRouter ; los 3 rechazaron `3.82M` con `HTTP 400`)*:
  - **Auditoría 1 pasada (`3.82M` entrada + `31.7K` salida):** RepoAtlas **`$0.40`** vs. Claude Sonnet 5.5 **`$7.95`** (`20.0×`), GPT-5.6 Terra **`$8.01`** (`20.2×`), Gemini 4 Neon **`$11.92`** (`30.0×`).
  - **1 parche `.patch` en caché (`PATCH-SEC-01`):** RepoAtlas **`$0.0395`** vs. Claude **`$7.67`** (`193.9×`), GPT **`$7.67`** (`194.1×`), Gemini 4 Neon **`$11.50`** (**`290.9×`**).
  - **Auditoría + 3 parches (`22.93M` entrada + `57.2K` salida):** RepoAtlas **`$0.60`** vs. Claude **`$46.42`** (`77.1×`), GPT **`$46.54`** (`77.3×`), Gemini 4 Neon **`$69.63`** (**`115.7×`**; seguiría costando `~$12–$18` incluso con un `90%` de caché hipotético).
  - **Volumen del 18 dic (`42.41M` tokens de entrada):** RepoAtlas **`$0.42–$4.24`** vs. Claude/GPT **`$84.83`** vs. Gemini 4 Neon **`$127.24`**.
- **Parches en caché + `git apply --check`:** **`2 / 3`** parches limpios (`100%` cache hit redondeado, `19,101,184 / 19,109,643` tokens · `$0.0395` / `290.9×` más barato en `PATCH-SEC-01`).
- **Compuerta paralela SubQ Snap 1.3:** **`8 / 8`** servicios en **`1,676 ms`** (`760 ms`/repo · **`$0` salida** · `$0.0004485`).
- **Reproducir:** `npm run benchmark:offline` o `SUBQ_API_KEY=... npm run benchmark:subq`.

> Creado para el desafío SubQ Contextmaxxing — [`https://subq.ai/contextmax`](https://subq.ai/contextmax) (`#BuiltWithSavant` `#contest` `@subquadratic`).

---

## Inicio rápido (Principiantes y Desarrolladores)

Cero dependencias externas (`0 dependencias npm`). Solo requiere **[Node.js ≥ 20](https://nodejs.org/)**.

### Opción 1 — Lanzador de escritorio en 1 clic (Recomendado para principiantes)
Descarga el paquete listo para usar (**[`RepoAtlas-v1.1.0.zip`](https://github.com/bmubook/repo-atlas/releases/latest/download/RepoAtlas-v1.1.0.zip)** · [Lanzamientos](https://github.com/bmubook/repo-atlas/releases/latest)), descomprímelo y haz doble clic en el archivo de tu sistema operativo:
- **Windows:** [`Start-RepoAtlas.bat`](./Start-RepoAtlas.bat)
- **macOS:** [`Start-RepoAtlas.command`](./Start-RepoAtlas.command)
- **Linux:** [`./start-repoatlas.sh`](./start-repoatlas.sh)

Comprueba Node.js ≥ 20, inicia el servidor local en `127.0.0.1` (eligiendo automáticamente otro puerto si `4173` está ocupado) y abre RepoAtlas en una ventana de aplicación independiente.

### Opción 2 — Instalar como app de escritorio (PWA)
Con `http://localhost:4173` abierto en Chrome o Edge, haz clic en **Instalar RepoAtlas** en la barra de direcciones para crear un acceso directo en tu escritorio (0 MB extra).

### Opción 3 — Terminal / Ejecución directa con `npx`
```bash
npx github:bmubook/repo-atlas
```
O clonando localmente:
```bash
git clone https://github.com/bmubook/repo-atlas.git
cd repo-atlas
node server.js
```
Y abre en tu navegador:
```text
http://localhost:4173
```

---

## Configuración en 30 segundos y Modo Demo

1. **Prueba sin clave API:** Pulsa **Explorar espacio de demo primero (sin clave API)** para explorar los 5 proyectos de `demo-workspace/`, estimar tokens BPE, dividir carpetas y exportar plantillas localmente sin coste.
2. **Conecta SubQ Savant 1.4 (BYOK):** Obtén tu clave en [`console.subq.ai/api-keys`](https://console.subq.ai/api-keys) y pégala en RepoAtlas (se guarda solo en `.env` local, ignorado por Git).
3. **Conecta GitHub (Opcional):** Usa **Crear token de GitHub (preconfigurado)**, `gh auth login`, un nombre de usuario público o cualquier URL directa de repositorio.

---

## Capacidades y Seguridad

- **Descubrimiento multiplataforma (`src/discovery.js`):** Compatible con Windows, macOS y Linux (`~/Developer`, `~/Projects`, `/Volumes`, omitiendo `~/Library` y cachés del sistema), más desglose de carpetas para monorepos enormes.
- **4 lentes sobre Prompt Cache + Chat por < $0.01 (`src/savant.js`):** Inteligencia del portafolio, Plantillas y duplicados, Auditoría de seguridad/bugs (con selector de proyecto integrado) y Preparación de lanzamiento.
- **v1.1.0 — SubQ Snap 1.3 System One Instant Launch Gate (`src/snap.js`, `POST /v1/systemone`, `$0.04 / 1M` entrada, `$0` salida, `~136 ms`):** Evaluación instantánea mediante preguntas estructuradas `noul`, `choice` y `score` con porcentajes de confianza.
- **v1.1.0 — Motor de parches Git unificados en caché y validación `git apply --check` (`POST /api/generate-patch`, `POST /api/patch/check`):** Reutiliza la caché caliente de Savant 1.4 (`< 1¢`) para generar parches `.patch` descargables y trasplantes de módulos entre repositorios, verificados en modo solo lectura con `git apply --check` sin modificar tus archivos locales, además de exportaciones **AI Agent Handoff (`.md`)** por alcance.
- **Informes persistentes y Exportación:** Guardado automático en `reports/` (**Cargar último informe guardado**), descargas `.md` / `.json` y exportador de módulos limpios (`SONNET_HANDOFF_PROMPT.md`).
- **Privacidad y Seguridad:** Servidor ligado únicamente a `127.0.0.1`, protección DNS-rebinding y CSRF, cabeceras `X-Frame-Options: DENY`, ocultación local automática de `.env*`, `.dev.vars*`, `secrets/`, tokens y claves privadas antes de salir de tu equipo, y accesibilidad **WCAG 2.2 AAA** en 4 idiomas (`EN`, `AR`, `FR`, `ES`).

---

## Verificación y Licencia

```bash
npm test
```

Licencia: [MIT](./LICENSE)
