# TekkenCoach: estudio de viabilidad comercial

> **Fecha:** 21 de diciembre de 2026 · **Tipo:** investigación con fuentes web · **Alcance:** convertir el prototipo actual en un producto de pago
>
> **Reglas que sigue este informe:**
> - Toda cifra externa lleva su enlace.
> - Lo que no se pudo verificar se dice así, de forma explícita.
> - Las **estimaciones propias** van marcadas con 🧮 y muestran el cálculo, para que cualquiera pueda cambiar los supuestos.
> - No es asesoramiento legal. Las conclusiones legales son un análisis de riesgo que debe validar un abogado de PI.

---

## 0. Resumen ejecutivo

| Pregunta | Respuesta corta |
|---|---|
| ¿Es viable **solo con Tekken 8** como negocio que pague un sueldo? | **No.** En el mejor caso realista da un *side-income* de cientos a pocos miles de USD/mes. El techo teórico de todo el mercado Tekken 8 en PC ronda los **0,2–0,45 M USD de ARR** (🧮 §1.4). |
| ¿Se puede vender **tal como está hoy**? | **No.** Hay cuatro bloqueos: (1) nombre y arte con PI de Bandai Namco (43 retratos, 43 banners y 30 iconos de rango en `public/`); (2) la IA depende de la suscripción personal de Codex/ChatGPT del usuario; (3) `SendInput` (inyección de inputs) va dentro de un producto de pago; (4) hace falta Node y Python instalados y el ejecutable no está firmado. |
| ¿Hay un camino rentable? | **Sí, con un pivote:** *coach* de IA **multi-juego** de lucha (empezando por **SF6**, que tiene unas 3 veces la población de Tekken 8 en Steam), con marca propia, IA en modo **BYOK + plan Pro con modelos pequeños**, solo lectura pasiva (OCR + mando) y alianzas con creadores y coaches. |
| Veredicto | **PIVOT (Go condicionado).** No-Go para un producto comercial "TekkenCoach" solo de Tekken 8. Go para validar, con menos de 5.000 USD, un *coach* multi-FGC con marca neutra. |

---

## 1. Tamaño real del mercado (TAM / SAM / SOM)

### 1.1 Qué hace TekkenCoach hoy (revisión del repo, solo lectura)

- **Pila técnica:** Node/Express + React/Vite (`package.json`), un *sidecar* de Python (`telemetry/`) y un *launcher* `.bat`. Solo Windows.
- **Datos:** `data/generated/manifest.json` declara **43 personajes**, **6.681 movimientos oficiales**, **519 combos comunitarios** y **483 castigos verificados**. Las fuentes son guías de TekkenDocs con autor (p. ej. Romanjelly, BOK DIBI, Ishan, Heavenly) y Wavu Wiki.
- **IA:** `server/codexBridge.ts` lanza la CLI local `codex` con la suscripción de OpenAI **del usuario** (README: *"powered by your local OpenAI Codex subscription"*).
- **Automatización:** `telemetry/practice_setup.py` usa **Win32 `SendInput`** para navegar por los menús de Tekken 8 (Practice Auto-Setup).
- **Arte incluido en el repo:** `public/fighters` (43), `public/banners` (43) y `public/ranks` (30 PNG con nombres oficiales como `battle-ruler.png` y `1st-dan.png`).

### 1.2 Tekken 8: ventas y jugadores reales

| Métrica | Dato | Fuente |
|---|---|---|
| Lanzamiento | 26 de enero de 2024 | [Gematsu](https://gematsu.com/2025/02/tekken-8-sales-top-three-million-dlc-character-anna-williams-announced) |
| Ventas oficiales | **2 M** al primer mes (feb. 2024) y **3 M** al año (feb. 2025). Es la **última cifra oficial encontrada**: no hay actualización de 2026. | [Wccftech](https://wccftech.com/tekken-8-has-sold-2-million-units-in-one-month-says-bandai-namco/), [Game Developer](https://gamedeveloper.com/business/tekken-8-sales-punch-up-to-3-million-copies-in-first-year) |
| Pico histórico en Steam | 46.139 (SteamCharts, ene. 2024) / 49.977 (SteamDB, según prensa). La diferencia viene del método de muestreo. | [SteamCharts](https://steamcharts.com/app/1778820), [GamingBolt](https://gamingbolt.com/?p=577132) |
| Media mensual en Steam, jun. 2026 | **6.486** de media / 11.390 de pico | [SteamCharts](https://steamcharts.com/app/1778820) |
| Media mensual en Steam, nov. 2026 | **4.510** de media / 7.013 de pico (**−30 %** de media desde junio) | [SteamCharts](https://steamcharts.com/app/1778820) |
| Crisis de la Season 2 (abr. 2025) | Reseñas recientes "Overwhelmingly Negative" y caída a unos 6.040 de pico en 24 h | [PC Gamer](https://www.pcgamer.com/games/fighting/tekken-8s-newest-season-is-being-dogpiled-with-negative-reviews-as-director-says-theres-a-disconnect-between-what-the-community-wants-and-what-the-developer-is-doing), [esports.gg](https://esports.gg/news/tekken-8/tekken-8-steam-numbers-season-2-emergency-patch) |
| Reparto PC / consola | **No hay dato oficial.** Una estadística de un fan (Reddit, recogida por DSOGaming) da PC 53,18 %, PlayStation 39,35 % y Xbox 7,47 %, con método desconocido. | [DSOGaming](https://www.dsogaming.com/news/pc-appears-to-be-the-most-popular-platform-for-tekken-8/) |

**Lectura honesta:** Tekken 8 está en fase madura y en declive suave en PC. Tiene picos cuando sale un personaje nuevo (unos 12.000 en mayo de 2026, según [TwistedVoxel](https://twistedvoxel.com/tekken-8-reaches-highest-steam-player-count-in-over-a-year-following-kunimitsu-update-and-yujiro-hanma-reveal/)), pero la base estable a finales de 2026 es de **unos 4.500 concurrentes de media**.

### 1.3 Mercado de juegos de lucha en PC (para expandirse a varios juegos)

| Juego | Ventas oficiales | Media Steam nov. 2026 | Pico histórico Steam | Fuente |
|---|---|---|---|---|
| **Street Fighter 6** | **>8 M** (dic. 2026) | **13.959** | 72.217 (may. 2026) | [Gematsu](https://www.gematsu.com/2026/12/street-fighter-6-sales-top-eight-million), [SteamCharts](https://steamcharts.com/app/1364780) |
| Tekken 8 | 3 M (feb. 2025) | 4.510 | 46.139 | ver arriba |
| Guilty Gear -Strive- | >3 M | 1.129 | 30.939 (2021) | [KitGuru](https://www.kitguru.net/tech-news/mustafa-mahmoud/guilty-gear-strive-officially-surpasses-3-million-copies-sold), [SteamCharts](https://steamcharts.com/app/1384160) |
| Fatal Fury: CotW | Sin dato global. Lanzamiento flojo: unas 6.302 copias físicas de PS5 en Japón en 2 semanas, y el CEO de SNK dejó el cargo. | 629 | 4.592 | [VGC](https://www.videogameschronicle.com/news/snk-ceo-steps-down-after-heavily-marketed-fatal-fury-city-of-the-wolves-seemingly-muted-launch), [SteamCharts](https://steamcharts.com/app/2492040) |
| Tekken 7 | >12 M | 546 | 18.766 | [Wccftech](https://wccftech.com/tekken-8-hits-3-million-sold-year-after-launch-milestone-faster-than-tekken-7/), [SteamCharts](https://steamcharts.com/app/389730) |
| **2XKO (Riot)** | **Fin del desarrollo activo en dic. 2026** por baja retención, con reembolsos | sin dato (no está en Steam) | n/d | [Riot Games](https://www.riotgames.com/en/news/2xko-active-development-ends-december-2026), [PC Gamer](https://pcgamer.com/games/fighting/riot-is-ending-development-of-its-2xko-fighting-game) |

- **Suma de medias en Steam (nov. 2026) de los 5 juegos medidos:** unos **20.773 concurrentes**. Tekken 8 es el **22 %**. SF6 es el **67 %**.
- Capcom afirma que la **mayoría de sus ventas son en PC** ([PC Gamer](https://www.pcgamer.com/gaming-industry/capcom-makes-the-majority-of-its-sales-on-pc-and-it-expects-the-ratio-to-continue-increasing)). Esto refuerza que **SF6 es la expansión obvia**.
- **"Tamaño del mercado de juegos de lucha" en dólares:** solo aparecieron informes de pago de consultoras sindicadas, con metodología opaca (p. ej. 3.200 M USD en 2025 según [MarketResearch.com/APO](https://www.marketresearch.com/APO-Research-Inc-v4273/Global-Fighting-Games-Growth-Trends-40400094)). **No son fiables** y aquí no se usan. Newzoo y Circana no publican en abierto la cuota del género de lucha.
- **2XKO y Fatal Fury son avisos claros:** ni Riot, con presupuesto casi ilimitado, consiguió retener jugadores. El mercado FGC está muy concentrado en SF6 y Tekken.

### 1.4 TAM / SAM / SOM (🧮 estimación propia con supuestos explícitos)

Steam no publica usuarios activos mensuales (MAU), así que los derivo de los concurrentes medios:

> **MAU ≈ concurrentes medios × 24 h ÷ horas diarias medias por MAU**
> Supuesto: un MAU juega de media **0,5–1,0 h/día**, lo que equivale a 15–30 h/mes (no verificado).

| Nivel | Tekken 8 solo (PC) | Multi-FGC (los 5 juegos de §1.3, PC) |
|---|---|---|
| **TAM** (MAU en PC) | 4.510 × 24 ÷ (1,0 a 0,5) = **≈108.000–216.000 MAU** | 20.773 × 24 ÷ (1,0 a 0,5) = **≈500.000–1.000.000 MAU** |
| **SAM** (juega en Windows, entrena en Practice/Replay y aceptaría instalar una app de escritorio que captura pantalla; supuesto del 10–20 %) | **≈11.000–43.000** | **≈50.000–200.000** |
| **Techo de ingresos teórico** (todo el TAM como usuarios gratuitos × 2,1 % de conversión freemium media × 7,99 USD × 12) | 108k → 2.268 de pago → **≈217.000 USD ARR**; 216k → 4.536 de pago → **≈435.000 USD ARR** | **≈1,0–2,0 M USD ARR** |
| **SOM a 12 meses** (realista) | **60–350 usuarios de pago** (ver §5) | 350–1.500 usuarios de pago |

- La conversión del 2,1 % es la mediana de **RevenueCat**: conversión de descarga a pago a D35 en apps freemium, estable en 2025 y 2026 ([RevenueCat SOSA 2025](https://www.revenuecat.com/state-of-subscription-apps-2025/), [tendencias 2026](https://revenuecat.com/blog/growth/subscription-app-trends-benchmarks-2026)). El P90 freemium es del 7,9 %.
- ChartMogul considera "bueno" entre un 3 y un 5 % en SaaS freemium *self-serve* ([ChartMogul](https://chartmogul.com/reports/saas-conversion-report/)).
- **Conclusión dura:** aunque **todos** los jugadores de Tekken 8 en PC instalaran la app, el ARR con conversión media no llegaría ni a 0,5 M USD. **Tekken 8 solo no sostiene una empresa.**

### 1.5 Conversión y ARPU de referencia en apps compañeras de gaming

| Producto | Precio verificado | Contexto | Fuente |
|---|---|---|---|
| Mobalytics Plus | ≈9,99 USD/mes (≈5,83/mes en plan largo; 69,99 USD/año) | Adquirida por **ESL FACEIT Group** (mar. 2025) | [Mobalytics](https://mobalytics.gg/lol/glp/plus), [HexGate](https://hexgate.app/blog/mobalytics-alternatives/), [MergerLinks](https://app.mergerlinks.com/transactions/2025-03-17-mobalytics) |
| Blitz Premium | 3,99–4,99 USD/mes (según región/fuente) | Comprada por Swift (TSM) en 2019 | [HexGate](https://hexgate.app/blog/hexgate-vs-blitz-vs-mobalytics/), [ESPN](https://es.pn/2HAqXJz) |
| Leetify Pro | 5,99 USD/mes (**dato antiguo, sin confirmar en 2026**) | Detuvo el procesado de *demos* de FACEIT por **cambios caros en la API** | [Profilerr](https://profilerr.net/top-7-best-csgo-stat-trackers-to-use/), [Dust2.us](https://www.dust2.us/news/45779/update-leetify-halts-processing-faceit-demos-due-to-expensive-api-changes) |
| Trophi.ai (*coach* IA de simracing) | 12,99 USD/mes o 7,50 USD/mes anual (**según terceros**, no verificado en la web oficial) | Sigue activa. Financiación pública de 950.000 USD (may. 2026). | [Toolify](https://www.toolify.ai/tool/trophi-ai), [Trophi press](https://www.trophi.ai/press) |
| Overwolf (plataforma) | Pagó a creadores **240 M USD (2024)**, **>300 M USD (2025)** y **>400 M USD (2026)**. Los *mods* premium se reparten 50/50. | Sobre todo **publicidad**, no suscripciones | [Overwolf blog](https://blog.overwolf.com/in-game-creators-earn-big-overwolf-pays-out-240-million-in-2024/), [GamesBeat](https://gamesbeat.com/overwolf-pays-400-million-to-creators-in-2026-surpassing-1-2-billion-in-lifetime-payouts/) |

**Banda de precio validada por el mercado:** **4–10 USD/mes**. Por encima de 10 USD se compite con un coach humano de Metafy a 15–30 USD/hora (§2.3).

---

## 2. Competencia y sustitutos

### 2.1 Competidor nº 1: el propio Tekken 8 (gratis, dentro del juego)

| Función | Qué hace | Fuente |
|---|---|---|
| **My Replays & Tips** | Analiza tus repeticiones y sugiere **castigos recomendados, combos de ejemplo, golpes altos que puedes agachar y agarres**. Además deja **retomar el control 10 s** desde ese punto para probar la alternativa. | [ONE Esports](https://www.oneesports.gg/tekken/tekken-8-replays-and-tips/), [GamingBolt](https://gamingbolt.com/?p=573548) |
| **Super Ghost Battle** | Una IA aprende tus hábitos y puedes pelear contra tu propio *ghost* o el de otros jugadores | [Bandai Namco EU](https://en.bandainamcoent.eu/tekken/news/tekken-8-discover-about-super-ghost-battles?amp=), [esports.gg](https://esports.gg/guides/tekken-8/tekken-8-super-ghost-battle) |
| **Frame data en Practice** | Ventaja de frames tuya y del CPU en el modo Práctica | [Prima Games](https://primagames.com/gaming/how-to-find-and-read-tekken-8-frame-data) |
| "Punishment Training" como modo propio | **No verificado** como modo con ese nombre. Las fuentes lo tratan como una práctica, y la versión dentro del juego son los *tips* de castigo de Replays. | [ONE Esports](https://www.oneesports.gg/tekken/tekken-8-replays-and-tips/) |

**Implicación:** la propuesta "te digo qué castigo te faltó" **ya existe gratis** dentro del juego. TekkenCoach tiene que diferenciarse en tres cosas: **progresión guiada** (tutoriales y reps de `0/3`), **memoria entre sesiones** (historial y debilidades recurrentes) y **explicación en lenguaje natural**.

### 2.2 Herramientas comunitarias de Tekken 8 (gratis)

| Herramienta | Qué ofrece | Modelo | Fuente |
|---|---|---|---|
| **TekkenDocs** | Frame data, guías por personaje y combos. Frame data de T8 importado de Wavu. | Gratis. Código **sin licencia abierta** ("no puedes copiar ni distribuir el código"); datos usables "agradeciendo el crédito". | [Créditos](https://tekkendocs.com/credits), [GitHub](https://github.com/pbruvoll/tekkendocs) |
| **Wavu Wiki** | Wiki de mecánicas y frame data | Gratis. Texto propio en **CC0**; contenido del juego © Bandai Namco. | [Wavu:About](https://wavu.wiki/t/Wavu:About), [Wavu:Copyrights](https://wavu.wiki/t/Wavu:Copyrights) |
| **Wavu Wank** | Base de datos de partidas *ranked* | Gratis | Usada por ewgf.gg ([ewgf.gg/about](https://ewgf.gg/about)) |
| **ewgf.gg** | Analítica de partidas, *leaderboards*, distribución de rangos | Gratis, independiente | [ewgf.gg/about](https://ewgf.gg/about) |
| **Okizeme.gg** | Recurso comunitario, frame data (dice usar Wavu y TekkenDocs) | Gratis | [okizeme.gg/about](https://okizeme.gg/about) |
| **Kekken** | **No encontrado** en la búsqueda. No se puede evaluar. | n/d | — |
| **Overlays** (TekkenBotPrime, Tekken Overlay) | TekkenBotPrime **lee memoria** y deja de funcionar con cada parche. Tekken Overlay usa **inyección de DLL**. No se encontró soporte confirmado para T8. | Open source | [TekkenBot](https://github.com/dcep93/TekkenBot), [TekkenOverlay](https://github.com/TekkenOverlay/TekkenOverlay) |

**Lectura:** la comunidad ya cubre gratis el **dato** (frame data, combos, estadísticas). Lo que **nadie cubre bien** es el **coaching personalizado y accionable a partir de tu propia práctica**. Ese es el único hueco defendible. La arquitectura sin memoria ni DLL de TekkenCoach sí es una ventaja frente a los overlays.

### 2.3 Plataformas de coaching humano e IA: qué ha funcionado y qué ha cerrado

| Empresa | Estado | Lección | Fuente |
|---|---|---|---|
| **Metafy** (marketplace de coaches humanos) | Activa. En 2022 despidió al **23 %** de la plantilla aunque duplicaba ingresos. Cobra un 5 % al alumno más un 15 % al coach; Metafy Pro cuesta 99 USD/mes (69 anual) y elimina la comisión. Coaches de Tekken 8 a **15–50 USD/hora**. | El coaching humano escala mal y los márgenes son estrechos | [Yahoo/TechCrunch](https://ca.movies.yahoo.com/video-game-coaching-marketplace-metafy-182452160.html), [Whop](https://whop.com/blog/metafy/), [Metafy Tekken 8](https://metafy.gg/tags/coaching/tekken-8), [esports.gg](https://esports.gg/news/tekken-8/is-metafy-coaching-legit-i-got-tekken-lessons-to-find-out-review) |
| **Mobalytics** | Adquirida por ESL FACEIT Group (mar. 2025) | Ganó con **juegos gigantes (LoL/Valorant) que tienen API oficial** | [MergerLinks](https://app.mergerlinks.com/transactions/2025-03-17-mobalytics) |
| **Blitz** | Adquirida (Swift/TSM, 2019) y sigue operando con Premium | Mismo patrón: LoL y API oficial | [ESPN](https://es.pn/2HAqXJz) |
| **Leetify** (CS2) | Activa, pero tuvo que dejar de procesar *demos* de FACEIT por costes de API | **Depender de datos de terceros es un riesgo existencial** | [Dust2.us](https://www.dust2.us/news/45779/update-leetify-halts-processing-faceit-demos-due-to-expensive-api-changes) |
| **SenpAI.gg** (*coach* IA, YC) | **Cerrada**: "Out of Business" el 27/03/2024, tras levantar unos 2,9 M USD | El *coach* IA genérico no retiene usuarios | [PitchBook](https://pitchbook.com/profiles/company/225896-23), [Crunchbase](https://www.crunchbase.com/organization/senpai-gg) |
| **GOSU.AI** (*coach* IA, Vilnius) | **Cerrada** ("deadpooled"), tras levantar unos 5,12 M USD | Ídem | [Tracxn](https://tracxn.com/d/companies/gosuai/__c7ozBd72rN2o8xJLqRICFj4iFFOseXz0_pwjb6qU9zA) |
| **Omnic.AI** | Activa en 2025 (alianza con M80). Estado actual **no confirmado**. | Visión por computador sobre *gameplay* | [Yahoo Finance](https://finance.yahoo.com/news/m80-expands-access-ai-esports-162500706.html) |
| **GGPredict** (CS) | Estado **no confirmado** | — | [Crunchbase](https://www.crunchbase.com/organization/ggpredict-io) |
| **Insights.gg** | **No encontrado / no verificado** | — | — |
| **Trophi.ai** (simracing y Rocket League) | Activa, con grants públicos | Nicho con **telemetría oficial** (los simuladores exponen datos) | [Trophi press](https://www.trophi.ai/press) |

**Patrón:** quienes sobreviven (1) están en **juegos masivos con API o telemetría oficial**, (2) se monetizan con **publicidad y distribución** (Overwolf) o (3) son **adquiridos**. Los *coaches* IA *standalone* con capital riesgo (SenpAI, GOSU) **cerraron**. Los juegos de lucha **no tienen API oficial** de partidas, y eso obliga a usar OCR, que es frágil (§4).

---

## 3. Viabilidad legal, PI, datos, anti-cheat y ToS (crítico)

### 3.1 Propiedad intelectual de Bandai Namco: **riesgo ALTO hoy**

**Hechos verificados:**
- Bandai Namco envió un **aviso por infracción de marca** a la web TekkenMods. Exigía retirar **logos e imágenes de Tekken** porque, según la empresa, implicaban un falso patrocinio, y el *disclaimer* de "no afiliados" **no lo evitó** ([MP1st](https://mp1st.com/news/tekken-8-mods-website-receives-infringement-notice-from-bandai-namco)).
- Hubo retiradas por DMCA de vídeos de *mods* a través de la ACCS ([Techdirt](https://www.techdirt.com/2024/04/01/bandai-namco-copyright-strikes-youtubers-showing-off-game-mods/), [esports.net](https://www.esports.net/news/fighting-games/tekken-8-mods-taken-down)).
- "TEKKEN®" es **marca registrada** de Bandai Namco, como reconoce la propia Wavu ([Wavu:Copyrights](https://wavu.wiki/t/Wavu:Copyrights)).
- **No se encontró** ninguna política pública de Bandai Namco que permita el uso comercial de contenido de fans. Sus reglas de comunidad (EE. UU.) prohíben promocionar contenido de terceros sin aprobación escrita ([BNEA Community Rules](https://www.bandainamcoent.com/legal/community-events/community-rules)).
- La página de Términos de uso de BNEA (`/legal/terms-of-use`) devolvió **404** al consultarla, así que **no se pudo leer el texto**. Hay que revisarlo, junto al EULA de Steam de Tekken 8, antes de lanzar.

| Activo actual | Riesgo comercial | Acción obligatoria |
|---|---|---|
| Nombre **"TekkenCoach"** y dominio con "tekken" | **Alto** (marca registrada) | **Renombrar** con marca propia neutra. Como mucho, uso descriptivo "compatible con TEKKEN® 8" más un *disclaimer*. Lo debe validar un abogado, porque el uso nominativo varía por jurisdicción. |
| 43 retratos y 43 banners de personajes (`public/fighters`, `public/banners`) | **Alto** (copyright) | **Eliminar.** Usar nombre del personaje en texto, iniciales o iconografía original. |
| 30 iconos oficiales de rango (`public/ranks`) | **Alto**. TekkenDocs atribuye sus imágenes de rango a *tekkenwarehouse.com*, es decir, extraídas del juego ([créditos](https://tekkendocs.com/credits)). | **Eliminar.** Mostrar el rango como texto o con insignias de diseño propio. |
| Capturas del juego en marketing | Medio | Usar con moderación como uso informativo; nunca como identidad de marca. Validar con un abogado. |

### 3.2 Licencias de datos comunitarios

| Fuente | Licencia real (verificada) | Implicación comercial |
|---|---|---|
| **Wavu Wiki** | "All other content is available under **Creative Commons Zero (Public Domain)** unless otherwise noted", y además "All game content, materials, and recordings are copyright… Bandai Namco" ([Wavu:About](https://wavu.wiki/t/Wavu:About)) | El **texto propio de la wiki** (notas, estrategia) es reutilizable comercialmente sin atribución obligatoria. La atribución es recomendable igualmente. El frame data son hechos numéricos sobre el juego. |
| **TekkenDocs: código** | **Todos los derechos reservados**: "You are not allowed to copy, distribute the code… without explicit permission" ([README](https://github.com/pbruvoll/tekkendocs)) | No copiar código. |
| **TekkenDocs: datos** | "The data the website exposes **can be used**, we just appreciate that you give credit to tekkendocs.com and rbnorway.org" ([README](https://github.com/pbruvoll/tekkendocs)). **No menciona el uso comercial.** | Zona gris. Hay que **pedir permiso por escrito** y dar crédito visible. |
| **Guías con autor en TekkenDocs** (Romanjelly, BOK DIBI, Ishan, Heavenly, Nick RM…; ver `manifest.json`) | Son **obras con autor** (texto, selección de combos y tutoriales), no simples hechos | **Riesgo medio-alto** si se revenden. Lo correcto es pedir licencia o hacer *revenue-share* con los autores. También es una **oportunidad de marketing**: convertirlos en socios. |
| Frame data como hecho | En EE. UU. los hechos no son protegibles por copyright ([Feist v. Rural, 1991](https://en.wikipedia.org/wiki/Feist_Publications,_Inc.,_v._Rural_Telephone_Service_Co.)). En la UE existe además el **derecho *sui generis* sobre bases de datos**. | Lo más seguro es **generar datos propios** (por OCR o verificación interna) o licenciarlos. |

### 3.3 EULA, anti-cheat y `SendInput`

- **Hechos:**
  - Tekken 8 en PC ha tenido polémica sobre Denuvo: aparecía en el EULA de Steam y Harada lo negó ([PC Gamer](https://www.pcgamer.com/harada-says-tekken-8-wont-have-denuvo-tells-whining-fans-to-stop-your-tedious-allergic-reactions-to-every-single-thing-and-sit-quietly), [Dashfight](https://dashfight.com/news/no-plans-to-use-denuvo-drm-for-tekken-8-says-series-director-harada-3024)).
  - Bandai Namco ha sancionado el uso de software de terceros para acceder a la beta ([80.lv](https://80.lv/articles/bandai-namco-asks-players-not-to-play-the-cracked-version-of-tekken-8)).
  - **No se encontró** una cláusula pública específica sobre macros o inyección de inputs, ni un anti-cheat de kernel confirmado en Tekken 8 a fecha de hoy.
- **Análisis de riesgo** (no verificado jurídicamente):

| Componente | Riesgo técnico de ban | Riesgo comercial / reputacional | Recomendación |
|---|---|---|---|
| OCR de pantalla (WinRT) | Bajo: no toca el proceso del juego | Bajo | Mantener |
| Lectura de mando XInput o teclado | Bajo: es pasiva | Bajo | Mantener |
| **`SendInput` (Practice Auto-Setup)** | Bajo hoy (solo offline). **Desconocido si Bandai añade un anti-cheat**, porque la inyección sintética es justo lo que esos sistemas detectan. | **Alto**: un producto **de pago** que automatiza inputs es lo que un EULA típico llama "macro/automation" y es la acusación más fácil de hacer en la FGC | **Quitar de la build comercial.** Sustituirlo por la **checklist guiada** (ya existe `PracticeSetupChecklist.tsx` sin seguimiento en git). Como mucho, dejarlo como función *open source* aparte. |
| Coaching en vivo durante **partidas online** | n/d | **Muy alto**: asistencia en tiempo real equivale a trampa ante la comunidad | Bloquear explícitamente (detectar el modo de juego) y comunicar "solo Practice y Replay" |

### 3.4 Codex CLI / suscripción de ChatGPT: **no sirve de base para un SaaS**

Citas literales de OpenAI (verificadas):
- **Ámbito:** los Terms of Use cubren *"personal, non-commercial use of our Services by consumers"*. El uso por empresas y desarrolladores va por los [Business Terms](https://openai.com/policies/business-terms/) ([Terms of Use (EU)](https://openai.com/policies/terms-of-use/)).
- **Prohibido:** *"Automatically or programmatically extract data or Output"* y *"Modify, copy, lease, sell or distribute any of our Services"* ([RoW Terms](https://openai.com/policies/row-terms-of-use/)).
- **Prohibido:** *"You may not share your account credentials or make your account available to anyone else"* ([RoW Terms](https://openai.com/policies/row-terms-of-use/)).

**Conclusión:**
- Que cada usuario use **su propia** suscripción con la CLI en **su** PC es defendible como uso personal. Pero **no puedes cobrar por ese valor**: la IA la paga el usuario a OpenAI, y OpenAI puede cambiar la CLI, los límites o los términos cuando quiera.
- Un producto comercial necesita una de dos cosas:
  1. **API comercial** bajo Business Terms, con tu cuenta y tus costes.
  2. **BYOK** (el usuario pega su propia API key de OpenAI, Gemini o Anthropic).
- El modelo correcto es **BYOK gratis o barato + plan Pro alojado con modelos pequeños**.
- Riesgo añadido: **los modelos se retiran**. Por ejemplo, un agregador reporta que la API de GPT-5 mini se retiraba el 11/12/2026 ([UsagePricing](https://www.usagepricing.com/ai-token-pricing/openai/gpt-5-mini)); no verificado en la página oficial. Hace falta una capa de abstracción multi-proveedor.

### 3.5 Unit economics de la IA (precios oficiales a dic. 2026)

| Proveedor | Modelo pequeño (entrada / salida por 1M tokens) | Modelo medio (entrada / salida) | Fuente |
|---|---|---|---|
| OpenAI | `gpt-6-luna`: **0,10 / 0,50 USD** (caché 0,01) | `gpt-6.2-sol`: **2,00 / 10,00 USD** (caché 0,10) | [OpenAI pricing](https://developers.openai.com/api/docs/pricing) |
| Google | `gemini-3.5-flash-lite`: **0,30 / 2,50 USD** (imagen al mismo precio que texto) | `gemini-3.1-pro-preview`: **2,00 / 12,00 USD** | [Gemini pricing](https://aistudio.google.com/docs/pricing) |
| Anthropic | Claude Haiku 5.5: **0,10 / 0,50 USD** (prompts ≤100k) | Claude Sonnet 5.5: **2,00 / 10,00 USD** | [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing) |
| Todos | **Batch con −50 %** (asíncrono, no apto para tiempo real) | | mismas fuentes |

> Ninguna de las tres páginas muestra fecha de vigencia, y Gemini 3.8 Flash sube de precio el 01/01/2027. **Hay que revalidar los precios antes de fijar la tarifa.**

**🧮 Perfil de consumo de un usuario Pro "intenso" (supuesto):**
- 30 sesiones al mes.
- En cada sesión, **10 análisis visuales**: captura 720p de unos 1.200–1.600 tokens (supuesto basado en la fórmula aproximada ancho×alto/750 de la documentación de visión de Anthropic; verificar por proveedor) más unos 2.000 tokens de contexto. En total unos 3.500 tokens de entrada y 600 de salida por análisis.
- En cada sesión, además, **20 consultas de texto**: 3.000 tokens de entrada y 500 de salida cada una.
- **Total mensual:** visión 300 × 3.500 = 1,05 M de entrada y 0,18 M de salida; texto 600 × 3.000 = 1,8 M de entrada y 0,3 M de salida. **En conjunto, 2,85 M tokens de entrada y 0,48 M de salida.**

| Escenario de modelo | Cálculo | **Coste IA / usuario intenso / mes** |
|---|---|---|
| Pequeño (Luna / Haiku 5.5) | 2,85 × 0,10 + 0,48 × 0,50 | **≈0,53 USD** |
| Gemini 3.5 Flash-Lite | 2,85 × 0,30 + 0,48 × 2,50 | **≈2,06 USD** |
| Medio (Sol / Sonnet 5.5) sin caché | 2,85 × 2,00 + 0,48 × 10,00 | **≈10,50 USD** ❌ supera el precio de venta |
| Medio con 60 % de la entrada en caché | 1,14 × 2,00 + 1,71 × 0,10 + 4,80 | **≈7,25 USD** ❌ sigue sin margen |
| Usuario "moderado" (⅓ del intenso) con modelo pequeño | 0,53 ÷ 3 | **≈0,18 USD** |

**Conclusiones:**
1. Con **modelos pequeños por defecto**, el COGS de IA por usuario de pago es de **0,2–0,6 USD/mes**, un margen bruto excelente.
2. Usar **modelos medios** para todo **destruye el margen** a 5–13 USD/mes. Hay que **limitarlos** (p. ej. 20 "revisiones profundas" al mes) o dejarlos para BYOK.
3. **No regalar IA en el plan gratuito.** Con 15.000 usuarios gratis a solo 0,08 USD/mes serían unos 1.200 USD/mes de coste sin ingresos. El plan gratuito debe ser **local** (tutoriales, tracking del mando, datos) más BYOK.

---

## 4. Capacidad técnica y esfuerzo real para llegar a producción

### 4.1 Del prototipo al producto vendible

| Bloque | Situación actual | Qué hace falta | Coste verificado | 🧮 Esfuerzo (1 dev senior) |
|---|---|---|---|---|
| **Empaquetado** | Pide Node + Python y un `.bat` | **Tauri v2** con *sidecar* (Python empaquetado con PyInstaller, o portar la telemetría a Rust/C#). Tauri soporta *sidecars* (`bundle.externalBin`). | Gratis ([Tauri sidecar](https://v2.tauri.app/develop/sidecar/)) | 3–6 semanas |
| **Auto-updater** | No existe | Updater de Tauri: firma obligatoria, *"cannot be disabled"* | Gratis ([Tauri updater](https://v2.tauri.app/plugin/updater/)) | 1 semana |
| **Firma de código Windows** | Sin firmar | **Microsoft Artifact Signing** (antes Trusted Signing): **9,99 USD/mes** (Basic, 5.000 firmas) o 99,99 USD/mes (Premium). Admite desarrolladores individuales con validación de identidad. Learn lo marca como *public preview*. **El certificado EV ya no salta SmartScreen desde 2024**: la reputación se construye igual que con OV. | [MS Learn SKU](https://learn.microsoft.com/en-us/azure/trusted-signing/how-to-change-sku), [individuales](https://techcommunity.microsoft.com/blog/microsoftsecurityandcompliance/-/4273554), [SmartScreen](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation), [ToDesktop](https://www.todesktop.com/blog/posts/windows-apps-psa-ev-certs-do-not-grant-immediate-reputation-anymore) | 0,5–1 semana |
| Alternativa de firma | — | DigiCert, desde 44–62 USD/mes por certificado (la página es ambigua entre OV y EV) | [DigiCert](https://www.digicert.com/signing/code-signing-certificates) | — |
| **Cobros** | No existen | **Paddle** (MoR, gestiona el IVA global): **5 % + 0,50 USD**. **Stripe** con tarjetas EEE: 1,5 % + 0,25 € (sin MoR). **Stripe Managed Payments** (MoR): 3,5 %. ⚠️ **Lemon Squeezy no acepta altas y cierra el 31/03/2027.** | [Paddle](https://www.paddle.com/pricing), [Stripe](https://stripe.com/pricing), [Lemon Squeezy](https://www.lemonsqueezy.com/pricing) | 2–3 semanas (auth + licencias + webhooks) |
| **IA comercial** | Codex CLI personal | *Proxy* propio con medición de uso, límites, enrutado multi-proveedor y BYOK | Ver §3.5 | 3–5 semanas |
| **OCR robusto** | Ajustado a un *setup* concreto | Multi-resolución, *scaling* del HUD, varios idiomas de la interfaz del juego, HDR y tolerancia a parches visuales, con matriz de pruebas | — | 4–8 semanas, más mantenimiento continuo |
| **Sustituir PI** | Retratos, banners e iconos oficiales | Iconografía original y marca nueva | Depende del diseñador | 2–4 semanas |
| **Quitar `SendInput`** | Activo | Checklist guiada (ya hay un componente) | — | 0,5 semanas |
| **Privacidad (RGPD)** | Las capturas se mandan a la IA | Política de privacidad, consentimiento y retención mínima | Abogado | 1–2 semanas |
| **Consolas** (≈47 % de jugadores según la estadística de fans) | No soportadas | Capturadora con OCR del vídeo, o **subida de clips** con análisis asíncrono (más barato con Batch al −50 %) | — | 6–10 semanas |
| QA y beta cerrada | — | 50–100 testers con distintas GPU y resoluciones | — | 4–6 semanas |

### 4.2 Equipo y plazos (🧮)

| Configuración | v1 vendible (PC, T8, sin consola) | + SF6 + consola por clips |
|---|---|---|
| **1 founder full-stack** (diseño externalizado) | **6–9 meses** | +4–6 meses |
| **2–3 personas** (full-stack, ML/visión, diseño/comunidad) | **3–5 meses** | +2–3 meses |

**Riesgo técnico nº 1:** el OCR del HUD **se rompe con cada parche de interfaz**, igual que TekkenBotPrime se rompe con cada parche de memoria. Es mantenimiento **permanente** por juego, y multiplica el coste del enfoque multi-juego.

---

## 5. Inversión, costes, precio y proyecciones

### 5.1 Inversión inicial

| Concepto | Bootstrap (founder sin sueldo) | Lanzamiento serio | Fuente / naturaleza |
|---|---|---|---|
| Sociedad | ≈500 USD (Delaware vía Stripe Atlas, primer año de agente incluido; luego 100 USD/año) | Igual, más contable | [Rho](https://www.rho.co/blog/stripe-atlas-review) (tercero). Si se constituye en España o LatAm el coste es otro: **no verificado aquí**. |
| Firma de código | 120 USD/año (9,99 × 12) | 120–1.200 USD/año | [MS Learn](https://learn.microsoft.com/en-us/azure/trusted-signing/how-to-change-sku) |
| Revisión legal de PI, ToS y privacidad | 🧮 1.000–3.000 USD | 🧮 5.000–10.000 USD | Estimación, **no verificada** (pedir presupuesto) |
| Arte y marca originales | 0 USD (iconos, texto y tipografía) a 🧮 1.500 USD | 🧮 5.000–15.000 USD | Estimación, **no verificada** |
| Infra y APIs (beta, 6 meses) | 🧮 300–800 USD | 🧮 2.000–5.000 USD | Derivado de §3.5 |
| Marketing con creadores FGC | 0–2.000 USD (1–2 integraciones pequeñas) | 10.000–40.000 USD | Rangos públicos: **500–2.000 USD por vídeo** en canales medianos, o **2.500–18.000 USD** por integración en canales de juegos de 100k–500k suscriptores ([InfluencerFee](https://influencerfee.com/blog/gaming-youtube-sponsorship-rates/), [1of10](https://www.1of10.com/blog/youtube-sponsorship-rates/)). **Las tarifas de PhiDX, MainManSWE, etc. no son públicas**: hay que pedirlas directamente. |
| Sueldos | 0 USD (coste de oportunidad) | 🧮 2–3 personas × 9–12 meses, lo que domina todo el presupuesto | Supuesto |
| **Total en efectivo (sin sueldos)** | **≈2.000–8.000 USD** | **≈25.000–75.000 USD** más sueldos | |

### 5.2 Precio recomendado

| Plan | Precio | Contenido | Neto tras Paddle (5 % + 0,50) |
|---|---|---|---|
| **Free** | 0 | Tutoriales, tracking del mando, datos, Combo Dojo y checklist de Practice. **Sin IA alojada.** | — |
| **BYOK** | 0 o 2,99 USD/mes | Toda la IA usando la API key del usuario | 2,99 → **≈2,34 USD** (las comisiones fijas se comen el 22 %) |
| **Pro** | **7,99 USD/mes** o **59,99 USD/año** | IA alojada con modelo pequeño ilimitada (con *fair use*), 20 revisiones profundas al mes con modelo medio, historial e informes | 7,99 → **≈7,09 USD**; 59,99 → **≈56,49 USD/año (≈4,71 USD/mes)** |

- 4,99 USD/mes pierde un **15 %** solo en comisiones (0,75 USD). **Hay que empujar el plan anual.**
- **ARPU neto mixto (🧮):** 60 % mensual y 40 % anual, lo que da 0,6 × 7,09 + 0,4 × 4,71 ≈ **6,14 USD/mes**. Uso **6,00 USD** para ser conservador.
- **COGS por usuario de pago (🧮):** 0,53 USD de modelo pequeño, más 20 revisiones profundas (unos 0,35 USD), más infra variable, en total **≈1,00 USD/mes**.
- **Margen de contribución por usuario de pago ≈ 5,00 USD/mes.**

### 5.3 Tres escenarios a 12 meses (🧮, todos los supuestos a la vista)

**Fórmula de break-even:**

> **N usuarios de pago = (Fijos + Marketing + COGS gratis) ÷ (ARPU neto − COGS por usuario de pago) = (F + M + G) ÷ 5,00**

Supuestos comunes:
- COGS del plan gratuito: 0,02 USD por MAU gratis al mes (solo pruebas limitadas de IA con modelo pequeño).
- Fijos: firma, dominio, hosting de auth y licencias, herramientas.

| | **Pesimista** (solo T8, sin presupuesto) | **Base** (T8 bien ejecutado + creadores pequeños) | **Optimista** (T8 + **SF6** desde el mes 6, alianzas con creadores) |
|---|---|---|---|
| Instalaciones acumuladas | 4.000 | 15.000 | 60.000 |
| MAU gratis en el mes 12 | 1.500 | 5.000 | 18.000 |
| Conversión instalación a pago (comparar con la mediana freemium del 2,1 % y el P90 del 7,9 % de RevenueCat) | 1,5 % | ≈2,3 % | 2,5 % |
| **Usuarios de pago en el mes 12** | **60** | **350** | **1.500** |
| MRR bruto (× 7,99) | 479 USD | 2.797 USD | 11.985 USD |
| MRR neto (× 6,00) | 360 USD | 2.100 USD | 9.000 USD |
| COGS IA de pago (× 1,00) | −60 | −350 | −1.500 |
| COGS gratis (MAU × 0,02) | −30 | −100 | −360 |
| Fijos (🧮) | −80 | −180 | −400 |
| Marketing mensual | 0 | −1.000 | −3.000 |
| **Resultado operativo mensual (sin sueldos)** | **+190 USD** | **+470 USD** | **+3.740 USD** |
| Margen operativo sobre MRR neto | 53 % | 22 % | 42 % |
| **Break-even de caja** (sin sueldos) | (80 + 0 + 30) ÷ 5 = **22 de pago** ✔ | (180 + 1.000 + 100) ÷ 5 = **256** ✔ | (400 + 3.000 + 360) ÷ 5 = **752** ✔ |
| **Break-even con 1 sueldo modesto de 4.000 USD/mes** (supuesto) | (4.110) ÷ 5 = **822** ❌ (13× lo alcanzado) | (5.280) ÷ 5 = **1.056** ❌ (3× lo alcanzado) | (7.760) ÷ 5 = **1.552** ≈ alcanzado al cierre del año 1 |
| ARR neto al cierre (MRR neto × 12) | ≈4.300 USD | ≈25.200 USD | ≈108.000 USD |

**Comprobación contra el techo de §1.4:**
- **Base:** 350 usuarios de pago son entre el **8 y el 15 %** de todo el *pool* teórico de pago de Tekken 8 en PC (2.268–4.536). Es exigente, pero posible para la herramienta de referencia del nicho.
- **Optimista:** **no se alcanza con Tekken 8 solo**: 1.500 de pago equivalen al 33–66 % del techo de T8. Hace falta SF6 o varios juegos.
- **Pesimista:** los costes se cubren trivialmente, pero el resultado es un **hobby**, no un negocio.

---

## 6. Veredicto y hoja de ruta

### 6.1 ¿Viable como producto solo de Tekken 8?

**No como negocio principal.** El mercado de Tekken 8 en PC es de unos 4.500 concurrentes medios (nov. 2026) y bajando, con un techo teórico de menos de 0,5 M USD de ARR, y compite contra herramientas **gratuitas y excelentes** (los *tips* del propio juego, TekkenDocs, Wavu, ewgf.gg). **Sí es viable como *side-project* rentable** (cientos a ~2.000 USD/mes) **si** se resuelven antes los bloqueos legales y la dependencia de Codex.

### 6.2 Pivotes que sí lo hacen rentable (por prioridad)

1. **Coach IA multi-FGC con marca neutra** (p. ej. *"FrameCoach"*: el nombre es ilustrativo, hay que comprobar la marca). **SF6 primero**: 8 M de ventas, unos 14.000 concurrentes medios en Steam y mayoría de ventas de Capcom en PC. Tekken 8 queda como segundo juego. Reaprovecha la arquitectura de OCR, mando y LLM.
2. **BYOK + Pro Cloud con modelos pequeños.** El usuario técnico trae su key y el usuario casual paga 7,99 USD/mes o 59,99 USD/año. El COGS queda en unos 1 USD/mes y el margen de contribución en unos 5 USD.
3. **Alianza con autores y coaches** (TekkenDocs, guías de la comunidad, coaches de Metafy):
   - Licencia de sus guías con *revenue-share*. Así se resuelve el riesgo de datos **y** se gana distribución.
   - Botón "pasa tu informe a un coach humano" con comisión de afiliado.
   - Es el único canal de adquisición barato en un nicho pequeño.
4. **Open-core:**
   - Núcleo de telemetría y datos *open source*, que da credibilidad de *fair play* en la FGC y reaprovecha la CC0 de Wavu.
   - Coaching IA, historial y multi-juego como plan de pago.
   - El `SendInput` puede vivir solo en el repo abierto, fuera del binario comercial.
5. **Distribución vía Overwolf** (opcional). Overwolf ya paga a creadores (300–400 M USD/año) y reparte un 50 % en *mods* premium. A cambio aporta audiencia, pero se pierde el control y la marca.

### 6.3 Los 5 riesgos mortales y cómo mitigarlos **antes** de meter dinero

| # | Riesgo | Probabilidad / impacto | Mitigación previa a invertir |
|---|---|---|---|
| 1 | **C&D o DMCA de Bandai Namco** (nombre, retratos, iconos de rango) | Alta / fatal | Renombrar, eliminar **todo** el arte oficial y poner *disclaimer*. Consulta de 1–2 h con un abogado de PI. **No registrar dominios con "tekken".** |
| 2 | **Mercado pequeño y menguante** (T8 −30 % de media jun.→nov. 2026; 2XKO cerrado; FF CotW flojo) | Alta / alta | Arquitectura multi-juego desde el día 1, validar SF6 antes de escalar y **no levantar capital** en base a T8. |
| 3 | **Margen de la IA y dependencia del proveedor** (Codex no comercializable; modelos que se retiran; subidas de precio, como Gemini Flash el 01/01/2027) | Media / alta | *Proxy* multi-proveedor, modelos pequeños por defecto, límites de revisiones profundas, BYOK y **cero IA alojada en el plan gratuito**. |
| 4 | **Fragilidad del OCR** (parches de interfaz, resoluciones, idiomas) más la percepción de "herramienta de trampas" | Alta / media | Suite de *golden screenshots* por parche, modo degradado sin OCR, **solo Practice y Replay** con detección de modo, y quitar `SendInput` del binario de pago. |
| 5 | **Baja disposición a pagar**: sustitutos gratis (los *tips* del juego, TekkenDocs, Wavu) y la mediana freemium del 2,1 % | Alta / alta | **Validar con dinero real antes de construir:** landing con preventa anual a 29–39 USD. Objetivo: **≥100 preventas en 60 días** con menos de 1.000 USD de marketing. Si no se alcanza, **No-Go**. |

### 6.4 Hoja de ruta recomendada (decisiones con puertas de salida)

| Fase | Duración | Entregable | Puerta Go/No-Go |
|---|---|---|---|
| **0. Limpieza legal** | 2 semanas | Marca nueva sin arte oficial ni `SendInput` en la build; BYOK en lugar de Codex | Visto bueno del abogado de PI |
| **1. Validación** | 4–8 semanas | Landing, vídeo demo, preventa anual, 20 entrevistas (r/Tekken, Discords, autores de TekkenDocs) | **≥100 preventas** o **≥1.000 en lista de espera** con más del 10 % de conversión a preventa |
| **2. MVP comercial** | 3–4 meses | Tauri + *sidecar*, Artifact Signing, Paddle, *proxy* IA, OCR multi-resolución, beta de 100 usuarios | Retención D30 de pago **≥60 %** y COGS **≤1,50 USD** por usuario de pago |
| **3. Segundo juego (SF6)** | 2–3 meses | OCR y datos de SF6 con alianzas de datos | MRR **≥2.000 USD** antes de contratar a nadie |
| **4. Consola por clips** | 2–3 meses | Subida de clips y análisis asíncrono con Batch al −50 % | Solo si la fase 3 cumple |

---

## Anexo A: qué **no** se pudo verificar (para no venderlo como dato)

- Ventas de Tekken 8 posteriores a feb. 2025 (no hay cifra oficial en 2026).
- Reparto oficial PC/consola de Tekken 8.
- El texto de los Términos de uso de BNEA (la URL dio 404) y la cláusula exacta del EULA de Steam de Tekken 8 sobre software de terceros o macros.
- El estado actual de **Insights.gg**, **GGPredict** y **Omnic.AI**, y la existencia de **Kekken**.
- El precio actual de **Leetify Pro** (el dato tiene unos 2,5 años) y los precios oficiales de **Trophi.ai** (solo de terceros).
- Las tarifas de patrocinio de creadores concretos de la FGC (PhiDX, MainManSWE, etc.).
- Los MAU reales de Tekken 8 en PC. La cifra de §1.4 es un **modelo** con supuestos explícitos.
- Una cuota del género de lucha en dólares de una fuente fiable (Newzoo y Circana no la publican en abierto).

## Anexo B: fuentes principales

- **Mercado:**
  - [SteamCharts T8](https://steamcharts.com/app/1778820), [SF6](https://steamcharts.com/app/1364780), [GGST](https://steamcharts.com/app/1384160), [FF CotW](https://steamcharts.com/app/2492040), [T7](https://steamcharts.com/app/389730)
  - [Gematsu: T8 3 M](https://gematsu.com/2025/02/tekken-8-sales-top-three-million-dlc-character-anna-williams-announced), [Gematsu: SF6 8 M](https://www.gematsu.com/2026/12/street-fighter-6-sales-top-eight-million), [Riot: 2XKO](https://www.riotgames.com/en/news/2xko-active-development-ends-december-2026)
- **Benchmarks:** [RevenueCat](https://www.revenuecat.com/state-of-subscription-apps-2025/), [ChartMogul](https://chartmogul.com/reports/saas-conversion-report/), [Overwolf](https://gamesbeat.com/overwolf-pays-400-million-to-creators-in-2026-surpassing-1-2-billion-in-lifetime-payouts/)
- **Legal y datos:** [Wavu:Copyrights](https://wavu.wiki/t/Wavu:Copyrights), [TekkenDocs GitHub](https://github.com/pbruvoll/tekkendocs), [OpenAI RoW Terms](https://openai.com/policies/row-terms-of-use/), [OpenAI Service Terms](https://openai.com/policies/service-terms/), [MP1st: aviso de Bandai Namco](https://mp1st.com/news/tekken-8-mods-website-receives-infringement-notice-from-bandai-namco)
- **Costes:** [OpenAI pricing](https://developers.openai.com/api/docs/pricing), [Gemini pricing](https://aistudio.google.com/docs/pricing), [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing), [Artifact Signing SKU](https://learn.microsoft.com/en-us/azure/trusted-signing/how-to-change-sku), [Paddle](https://www.paddle.com/pricing), [Stripe](https://stripe.com/pricing), [Lemon Squeezy (cierre)](https://www.lemonsqueezy.com/pricing)
