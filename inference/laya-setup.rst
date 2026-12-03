Laya en Worksy
=============

Worksy consulta el servidor local de Laya por HTTP, sin importar torch en el
servicio FastAPI. El contrato se verificó en ``laya/laya/serve.py`` del checkout
local: ``POST /v1/systemone``, con ``model``, ``state``, ``questions`` y ``max_len``.

Requisitos
----------

Ejecuta un servidor Laya en tu propio equipo o red. Desde su repositorio,
instalado con el extra ``serve``, puedes usar PowerShell::

    $env:LAYA_HOST = '127.0.0.1'
    $env:LAYA_PORT = '8002'
    $env:LAYA_MODELS = 'multilingual'
    $env:LAYA_PRELOAD = '1'
    $env:LAYA_DEVICE = 'cpu'
    laya-serve

La primera carga necesita los pesos y puede tardar; esta integración no los
descarga ni los incluye en la imagen de Worksy. Espera a que termine y prueba
una predicción antes de seleccionar Laya. El puerto 8002 evita chocar con el
servicio de inferencia de Worksy (8000).

Para usar una GPU compatible, instala el runtime correspondiente, selecciona
``LAYA_DEVICE=cuda`` y comprueba el dispositivo de cada checkpoint en ``GET /health``.
Si activas ``LAYA_API_KEY``, el adaptador y la consulta de estado detallado
necesitan la misma clave Bearer.

Configuración
-------------

En el archivo local ``.env`` de Worksy::

    SCREENING_PROVIDER=laya
    LAYA_BASE_URL=http://host.docker.internal:8002
    LAYA_MODEL=multilingual
    LAYA_MODEL_VERSION=laya-ml@revision-de-tu-checkpoint
    LAYA_TIMEOUT_SECONDS=4
    LAYA_MAX_LEN=8192

Sustituye la versión por un identificador del checkpoint desplegado; se guarda
con los resultados (máximo 64 caracteres). El servidor no devuelve un identificador
de pesos fiable en todas sus respuestas; Worksy no inventa uno. Debes actualizar
este identificador si cambias los pesos o la calibración. Si Laya tiene
``LAYA_API_KEY``, configura la misma clave en Worksy. No subas el archivo .env.

``host.docker.internal`` se usa desde Docker. Si ejecutas inferencia directamente
en tu PC, usa ``http://localhost:8002``. La URL es una configuración del operador,
nunca un dato del usuario. Los CV se envían a ese servidor, sin redirecciones.

Recrea los servicios desde la raíz de Worksy::

    docker compose -f infra/docker-compose.yml --env-file .env --profile dev up -d --build api inference screening-worker

El servicio screening-worker forma parte del PR de ranking; debe estar integrado
para procesar las solicitudes. El tiempo del adaptador (4 s) debe ser menor que
el del worker (5 s). Para utilizar CPU con CV largos, mide la latencia antes de
activarlo. Un timeout produce un error, nunca un resultado del proveedor básico.

Decisiones y fallos
------------------

Las preguntas choice mantienen sus opciones. Se usa ``answer_confidence`` cuando
está disponible, o la probabilidad de la opción elegida en modo estricto; el campo
``confidence`` de Laya es entropía y no se utiliza como probabilidad.

Las preguntas score usan los niveles enviados en criteria (en orden) o una escala
de cinco niveles. El score de Laya, entre 0 y N-1, se normaliza a 0..1.
La calibración de las probabilidades con datos de validación sigue siendo necesaria
antes de interpretar la confianza como exactitud. La decisión final es humana.

Un 401/403 del servidor Laya se comunica como HTTP 424 con
``provider_authentication_failed`` y ``retryable=false``. El worker actual trata
ese 4xx como definitivo. Un servidor inaccesible o un timeout produce 503
reintentable. La falta de configuración produce 501, una respuesta inválida
produce 502 y un documento rechazado o truncado produce 422. Todos llevan
``code`` y ``retryable`` en ``application/problem+json``.

``INFERENCE_PROVIDERS`` usa ``baseline,laya`` cuando la variable está ausente.
Una lista vacía, un nombre desconocido o un duplicado impiden arrancar.
La guía de Jev explica cómo añadir el proveedor externo de forma explícita.
El servicio devuelve mensajes de error genéricos para proteger el contenido del CV.
``/healthz`` solo comprueba el proceso de inferencia; no garantiza disponibilidad
del servidor Laya ni que sus pesos estén cargados.

Validación
----------

``python -m pytest`` comprueba la traducción del contrato y los errores con un
transporte HTTP sintético, sin pesos ni GPU. La prueba opcional contra el servidor
real de Laya usa un router sintético y verifica el formato, no la calidad del modelo::

    # Señala la raíz del checkout de Laya antes de ejecutar las pruebas.
    $env:LAYA_SOURCE_DIR = '..\..\laya'
    python -m pytest

Prueba con pesos reales en Docker Desktop
-----------------------------------------

El entorno de evaluación del repositorio usa la imagen CPU ``worksy-laya-cpu:review``
y la caché ``worksy-smoke_laya-model-cache``. Su preparación inicial está en
``scripts/smoke-setup.rst``. Con ambas disponibles, ejecuta en PowerShell::

    $env:LAYA_EXTRA_MODELS = '{"smoke-multilingual":"convaiinnovations/laya-multilingual"}'
    docker run --rm --pull never --cpus 4 --memory 3g -p 127.0.0.1:8002:8002 `
      --mount 'type=volume,source=worksy-smoke_laya-model-cache,target=/home/laya/.cache/huggingface,readonly' `
      -e HF_HUB_OFFLINE=1 -e TRANSFORMERS_OFFLINE=1 -e LAYA_HOST=0.0.0.0 -e LAYA_PORT=8002 `
      -e LAYA_DEVICE=cpu -e LAYA_PRELOAD=1 -e LAYA_THREADS=4 -e OMP_NUM_THREADS=4 `
      -e LAYA_MODELS=smoke-multilingual -e LAYA_DEFAULT_MODEL=smoke-multilingual -e LAYA_EXTRA_MODELS `
      -e LAYA_REVISION=1720e3e3357cfe1e281542e223f8273b0890ca34 worksy-laya-cpu:review laya-serve

En otra consola, desde ``plataforma-empleo/inference`` y con las dependencias
de ``requirements-dev.txt`` instaladas, comprueba la revisión cargada y prueba
el adaptador por HTTP::

    Invoke-RestMethod http://127.0.0.1:8002/health
    $env:LAYA_BASE_URL = 'http://127.0.0.1:8002'
    $env:LAYA_MODEL = 'smoke-multilingual'
    $env:LAYA_MODEL_VERSION = 'laya-ml@1720e3e3357cfe1e281542e223f8273b0890ca34'
    $env:LAYA_TIMEOUT_SECONDS = '4'
    python -m pytest -q -s tests/test_live_providers.py -k laya --live-laya

El 26 de noviembre de 2026, ``/health`` confirmó esa revisión en CPU. Dos
solicitudes simultáneas con un perfil ficticio en español devolvieron ``choice``
y ``score`` en 1.177 y 1.554 ms, respectivamente. Otra solicitud con un
contexto de 128 tokens provocó un recorte que Worksy comunicó como HTTP 422.
En esas tres llamadas se midieron 6,76 segundos de CPU acumulados en el
contenedor. El pico de memoria del contenedor desde el arranque fue de 2,69 GiB.
Son medidas de una ejecución local. La precisión de las recomendaciones requiere
una evaluación independiente con referencias humanas.
