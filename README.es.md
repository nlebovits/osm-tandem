<h1><img src="ui/tandem.svg" alt="OSM Tandem" width="292"></h1>

[Read in English](README.md) · [![CI](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml/badge.svg)](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml)

Un agente de IA traza edificios para OpenStreetMap. Vos revisás los contornos en el navegador y decidís cuáles conservar.

## Inicio rápido

Pegá este mensaje en Claude Code, Codex o Gemini CLI en tu computadora.

```text
Instalá la skill de https://github.com/nlebovits/osm-tandem y abrí Tandem.
```

El agente instala Tandem e inicia un servidor local. Abrí el enlace que te pasa, dibujá o importá un límite y elegí **Empezar a mapear**. La próxima vez, basta con pedirle `Abrí Tandem`.

https://github.com/user-attachments/assets/e52f6e2c-efba-4a38-bf03-94a6bddfed71

### Elegir imágenes

Usá Esri World Imagery o abrí **Imágenes** para agregar un GeoTIFF, la URL de un GeoTIFF optimizado para la nube o un catálogo STAC. Con **Buscar imágenes abiertas** podés encontrar fotos de dron en OpenAerialMap.

### Revisar y exportar

Si las dos pasadas difieren, abrí **Revisar diferencias**. Compará los contornos sobre la misma imagen, elegí un trazado o marcá **Tengo dudas**. También vas a ver los techos que detectó una sola pasada. Probalo en **Tutorial → Ejemplos → Pergamino → Mastrángelo**.

Tus decisiones actualizan el borrador. Ajustá los vértices y las etiquetas y aprobá o rechazá cada contorno. **Guardar** conserva ambas alternativas en una sesión que podés volver a abrir. Con **Exportar** podés descargar tus decisiones o solo el GeoJSON de aprobados. Tandem nunca sube cambios a OSM.

## Qué incluye la guía del agente

[La guía](SKILL.es.md) sirve tanto para un agente como para un equipo. En ambos casos, los pasos son los mismos.

1. Buscar imágenes recientes e históricas en [Portolan](https://registry.portolan-sdi.org/), [STAC Index](https://stacindex.org/catalogs) y Esri Wayback. Alinearlas con puntos de referencia que no hayan cambiado.
2. Trazar techos sin ver los contornos existentes. Cuando haya dudas, consultar las sombras, las imágenes anteriores y el índice de vegetación de Sentinel-2 (NDVI), según la información disponible.
3. Revisar desplazamientos, huecos, duplicados y medianeras. Marcar los techos dudosos y dar prioridad a las diferencias en la división de los techos.

## Cómo lo desarrollamos

Probamos Tandem principalmente en barrios populares de Argentina y sus alrededores. Cada comparación nos ayudó a ajustar las instrucciones.

https://github.com/user-attachments/assets/ea31ff27-8ad4-4526-b0de-ee71e07ad683

- **[Papa Francisco](examples/papa-francisco/)**. Para 2023 estimamos 438 techos. Un relevamiento oficial en el barrio registró 529 edificaciones. Desde arriba, un mismo techo puede ocultar varias entradas. Comparar [imágenes de cinco años](https://papa-francisco.lebovitsnissim.chatgpt.site) ayudó a distinguir techos contiguos y elevó la estimación de 2026 de 444 a 497.
- **[Rosario](examples/rosario/)**. Los agentes mapearon [12 zonas de siete barrios](https://rosario-footprints.lebovitsnissim.chatgpt.site) sin ver los datos de OSM. Trazaron 500 contornos donde la comunidad había dibujado 389. Al comparar ambos mapas con las imágenes, me pareció que los trazados de los agentes eran tan buenos como los manuales y, muchas veces, mejores.
- **[Pergamino](examples/pergamino/)**. En 15 manzanas de ocho barrios, los trazados sobre imágenes satelitales se acercaron mucho a los que hicimos con fotos de dron. Las fotos de dron permitieron trazar los bordes con más precisión.

Estas comparaciones nos hacen pensar que, con Esri World Imagery y revisión humana, Tandem puede producir contornos de calidad igual o superior a la de OSM.

Abrí **Tutorial → Ejemplos → Rosario** y arrastrá el separador de la **Vista dividida** para comparar los mapas.

## Desarrollo

<details>
<summary>Instalación local, pruebas e integración continua</summary>

Usá [uv](https://docs.astral.sh/uv/getting-started/installation/) para instalar Python y las dependencias. La prueba del navegador también requiere Node.js 22 o posterior.

```sh
uv sync --locked --all-extras
uv run --locked python scripts/serve.py
```

La [integración continua](.github/workflows/ci.yml) usa Ruff, verifica la sintaxis de JavaScript, ejecuta las pruebas sin conexión y analiza la seguridad de las dependencias y los flujos de trabajo.

```sh
uv run --locked ruff format .
uv run --locked ruff check .
uv run --locked --all-extras python -m unittest discover -s tests -v
uv audit --locked
uvx zizmor==1.33.1 --offline .github/workflows
```

Usá `TANDEM_LANGUAGE=es` para ver los mensajes de la terminal en español. En el navegador podés elegir el idioma por separado.

</details>

## Fuentes y contribuciones

El código, la documentación y la guía de Tandem tienen licencia [Apache 2.0](LICENSE). La [fuente Inter](ui/fonts/OFL.txt), las imágenes y los datos de ejemplo conservan sus propias licencias. Adaptamos controles de la [importación de edificios de CABA](https://github.com/nicolaslazo/osm-bsas-building-import) de Nicolás Lazo ([licencia MIT](NOTICE)).

Los ejemplos usan fotos aéreas del IGN de Argentina, imágenes de [OpenAerialMap](https://openaerialmap.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) o [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), Esri World Imagery y Wayback, límites del ReNaBaP y datos modificados de Copernicus Sentinel. La copia de Rosario es © [colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright), bajo la ODbL.

Antes de aportar a OSM, verificá los permisos de las fuentes, compará el borrador con los edificios existentes y consultá a la comunidad local. Leé las [pautas de importación](https://wiki.openstreetmap.org/wiki/Import/Guidelines) y el [código de conducta para ediciones automatizadas](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct).
