<h1><img src="ui/tandem.svg" alt="OSM Tandem" width="292"></h1>

[Read in English](README.md) · [![CI](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml/badge.svg)](https://github.com/nlebovits/osm-tandem/actions/workflows/ci.yml)

Elegí un barrio y pedile a un agente de IA que trace sus edificios. Abrí el borrador en el navegador, corregí los contornos y las etiquetas, y decidí qué aportar a OpenStreetMap.

## Inicio rápido

Pegá esto en Claude Code, Codex o Gemini CLI en tu computadora.

```text
Instalá e iniciá https://github.com/nlebovits/osm-tandem en mi computadora.
Seguí «Abrir Tandem en tu computadora» en SKILL.es.md y pasame el enlace.
```

El agente usa [uv](https://docs.astral.sh/uv/) para instalar las dependencias con las versiones fijadas e iniciar un servidor local. Abrí el enlace y buscá un barrio. Dibujá un límite o importá un polígono GeoJSON. Elegí **Ejecutar agente** y luego **Empezar a mapear**. Seguí la actividad y los contornos en el mapa a medida que el agente guarda cada tesela. El borrador final se abre en la misma pestaña con todos los contornos pendientes de revisión.

**Mensajes del agente** muestra los mensajes, comandos, resultados y errores a medida que los informa el agente local. Podés ampliar el registro para investigar un problema o copiarlo antes de cambiar de proyecto. Tandem conserva las últimas 600 entradas en esta pestaña y acorta los textos largos. Revisá si hay datos sensibles antes de compartirlos.

## Elegir imágenes

El menú **Imágenes** del panel del proyecto muestra Esri World Imagery por defecto. Desde ahí podés abrir un GeoTIFF local o pegar la URL de un GeoTIFF optimizado para la nube (COG) o de un catálogo STAC. Elegí **Buscar imágenes abiertas** para consultar OpenAerialMap en tu zona. Si elegís Esri, Tandem comprueba que el recorte visible cubra el límite antes de iniciar el agente. Podés trabajar sin fecha de captura, imágenes anteriores o NDVI.

## Comparar y editar

En **Tutorial → Ejemplos → Rosario**, arrastrá el divisor de la **Vista dividida** para comparar el borrador con OpenStreetMap. Seleccioná **Primera pasada** para ver qué cambió con la revisión de las imágenes históricas.

Si aparece **Bordes sugeridos** en el filtro de revisión, seleccioná un techo para comparar el cambio propuesto. Antes de aprobar, podés aplicar el cambio o restaurar el contorno original.

Cada contorno empieza pendiente. Seleccioná un techo, ajustá sus vértices y etiquetas, y aprobalo o rechazalo.

**Guardar** descarga una sesión que podés volver a abrir. **Exportar → GeoJSON de aprobados** guarda solo los contornos aprobados y sus etiquetas. Tandem nunca sube cambios a OSM.

## Qué incluye la guía del agente

[SKILL.es.md](SKILL.es.md) describe cuatro pasos para el agente a cargo. El agente puede repartir las teselas entre otros agentes o recorrerlas en orden.

1. **Buscar y alinear imágenes.** Consultá [Portolan](https://registry.portolan-sdi.org/), [STAC Index](https://stacindex.org/catalogs) y Esri Wayback. Compará puntos de referencia estables entre fechas y comprobá cuánto desplazamiento queda.
2. **Trazar techos.** Dividí la zona en teselas. Seguí los aleros, verificá la dirección de las sombras y buscá edificios que hayan quedado sin trazar en los patios. Mantené los contornos existentes fuera del primer trazado.
3. **Revisar techos ambiguos.** Compará todas las fechas disponibles. Una imagen más antigua puede mostrar una separación entre edificios que hoy se tocan. Tandem resalta los bordes visibles en al menos tres capturas y sugiere ajustes pequeños para que los revises. El índice de vegetación de Sentinel-2 (NDVI) puede ayudar a identificar jardines, aunque un mismo píxel puede abarcar parte de un jardín y de un techo.
4. **Armar el borrador.** Revisá las uniones entre teselas para detectar huecos, duplicados y superposiciones. Marcá los contornos dudosos y las zonas sin imágenes para que los revise una persona.

## Cómo lo desarrollamos

Ajustamos las instrucciones a partir de comparaciones visuales en Argentina. Abrí **Tutorial → Ejemplos** para explorar 27 mapas de Rosario, Los Hornos, Papa Francisco y Pergamino.

- En **[Los Hornos](examples/los-hornos/)**, trazamos 49 sectores del Ex Club Planeadores y usamos las sombras y la vegetación para revisar los contornos dudosos.
- En **[Papa Francisco](examples/papa-francisco/)**, el trazado de 2026 produjo 444 contornos. La revisión de [cinco fechas](https://papa-francisco.lebovitsnissim.chatgpt.site) sugirió 497 techos. La estimación incluye 17 techos sin un contorno de enero. El visor conserva los trazos originales y permite comparar 470 estructuras posibles y 659 planos de techo de un análisis posterior.
- En **[Rosario](examples/rosario/)**, ocultamos OSM durante el trazado. La [comparación de 12 zonas](https://rosario-footprints.lebovitsnissim.chatgpt.site) abarcó 500 contornos trazados por el agente y 389 elementos de OSM. Al mirar las imágenes, muchas veces preferí los contornos del agente.
- En **[Pergamino](examples/pergamino/)**, al comparar imágenes satelitales y de dron en nueve manzanas encontramos desplazamientos sistemáticos. Agregamos controles de alineación y repetimos el ejercicio en [otras 12 manzanas de Argentina](examples/argentina/).

## Desarrollo

Desde una copia del repositorio, usá [uv](https://docs.astral.sh/uv/getting-started/installation/) para preparar Python y las dependencias con sus versiones fijadas, incluido el lector opcional de GeoParquet.

```sh
uv sync --locked --all-extras
uv run --locked python scripts/serve.py
```

La [integración continua](.github/workflows/ci.yml) se ejecuta en cada pull request y en los cambios que se suben a `main`. Verifica el formato y las reglas de análisis estático y seguridad de Ruff, comprueba la sintaxis de JavaScript y ejecuta pruebas sin conexión. También usa `uv audit` para detectar vulnerabilidades conocidas en las dependencias fijadas y zizmor para revisar la seguridad de los flujos de GitHub Actions.

```sh
uv run --locked ruff format .
uv run --locked ruff check .
uv run --locked --all-extras python -m unittest discover -s tests -v
uv audit --locked
uvx zizmor==1.33.1 --offline .github/workflows
```

La prueba del paquete de tareas del navegador también usa Node.js 22 o posterior. Para ver la ayuda y los mensajes de la terminal en español, anteponé `TANDEM_LANGUAGE=es` al comando. Por ejemplo, `TANDEM_LANGUAGE=es uv run --locked python scripts/serve.py`. En el navegador podés elegir el idioma por separado.

## Fuentes y contribuciones

El código, la documentación y la guía de Tandem tienen licencia [Apache 2.0](LICENSE). La [fuente Inter](ui/fonts/OFL.txt), las imágenes y los datos de ejemplo conservan sus propias licencias.

Los ejemplos usan fotos aéreas del IGN de Argentina, imágenes de [OpenAerialMap](https://openaerialmap.org/) ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) o [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)), Esri World Imagery y Wayback, límites del ReNaBaP y datos modificados de Copernicus Sentinel. La copia de Rosario es © [colaboradores de OpenStreetMap](https://www.openstreetmap.org/copyright), bajo la ODbL.

Antes de aportar a OSM, verificá los permisos de las fuentes, compará el borrador con los edificios existentes y consultá a la comunidad local. Leé las [pautas de importación](https://wiki.openstreetmap.org/wiki/Import/Guidelines) y el [código de conducta para ediciones automatizadas](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct).
