Jev en Worksy
=============

El adaptador envía una petición ``POST /v1/systemone`` a la API de TypeSafe
por cada evaluación admitida. Actívalo solo para texto cuyo envío externo
esté autorizado. El proveedor recibe el texto del CV, la descripción de la
vacante y los criterios solicitados. Para la primera conexión usa el ejemplo
ficticio de la prueba. La recomendación resultante requiere revisión humana.

Configuración local
-------------------

Desde ``plataforma-empleo/inference``, en PowerShell con Python 3.12::

    python -m pip install -r requirements-dev.txt
    $env:INFERENCE_PROVIDERS = 'baseline,laya,jev'
    $env:JEV_BASE_URL = 'https://api.typesafe.ai'
    $env:JEV_MODEL = 'jev-1.14.0'
    $env:JEV_TIMEOUT_SECONDS = '4'
    $env:JEV_MAX_REQUESTS = '1'
    python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1

Introduce ``TYPESAFE_API_KEY`` mediante el entorno privado del proceso
servidor. El adaptador lee la clave al arrancar. Baseline y Laya están
registrados por defecto. Quitar ``jev`` de la lista desactiva su adaptador
y evita leer su configuración. ``GET /healthz`` enumera los registrados
sin hacer peticiones a TypeSafe. La primera evaluación satisfactoria confirma
la conexión, el acceso al modelo y la versión que realmente respondió.

Para ejecutar el mismo servicio en Docker, desde ``plataforma-empleo`` y con
las variables anteriores definidas en el entorno del servidor::

    docker build -t worksy-inference:jev-local inference
    docker run --rm -p 127.0.0.1:8000:8000 -e INFERENCE_PROVIDERS -e TYPESAFE_API_KEY `
      -e JEV_BASE_URL -e JEV_MODEL -e JEV_TIMEOUT_SECONDS -e JEV_MAX_REQUESTS worksy-inference:jev-local

El Compose de desarrollo transmite estas variables al servicio de inferencia.
Selecciona explícitamente ``SCREENING_PROVIDER=jev`` en la API solo cuando
se autorice el consumo. El límite de envíos se aplica en cada proceso.

Contrato, créditos y observabilidad
-----------------------------------

El modelo predeterminado está fijado a ``jev-1.14.0``. Si se usa un alias,
Worksy conserva el campo ``model`` de la respuesta en ``model_version`` y
``X-Model-Version``. En una pregunta ``choice``, la probabilidad corresponde
a ``probabilities[choice]``. En ``score``, se divide la puntuación devuelta por
el último índice de la escala. Una escala vacía de Worksy se traduce a cinco
niveles. El adaptador comprueba las opciones, la leyenda de la escala, los
valores finitos y la suma aproximada de las probabilidades (tolerancia absoluta
local de 0,01). Estas puntuaciones describen la respuesta al criterio.

``JEV_MAX_REQUESTS`` limita los envíos por proceso desde su arranque. El
valor predeterminado es 1 y el valor 0 bloquea los envíos. El adaptador reserva
cada intento antes de abrir la conexión, también con peticiones simultáneas.
Un timeout consume el intento porque TypeSafe podría haber procesado el envío.
El adaptador hace un solo POST por intento. Cada réplica y cada proceso nuevo
tienen su propio contador. Usa una única instancia para un experimento con
un límite total de una petición.

====================================  =======  =====================================
Código de Worksy                      HTTP     Acción
====================================  =======  =====================================
``unknown_provider``                  400      Revisar el registro
``invalid_request``                   400/422  Corregir el cuerpo de Worksy
``provider_rejected_input``           422      Revisar formato, tamaño o modelo
``provider_authentication_failed``    424      Revisar clave y permisos (401/403)
``provider_insufficient_credits``     424      Revisar facturación (402)
``provider_rate_limited``             429      Esperar antes de reintentar
``provider_request_limit_reached``    429      Revisar el límite experimental
``provider_not_configured``           501      Configurar la clave
``provider_invalid_response``         502      Revisar el contrato de respuesta
``provider_unavailable``              503      Reintentar tras la indisponibilidad
``provider_internal_error``           500      Investigar con el ID de petición
====================================  =======  =====================================

Solo ``provider_rate_limited`` y ``provider_unavailable`` devuelven
``retryable=true``. Worksy comunica un ``Retry-After`` válido del proveedor
en segundos. El worker lee ``retryable``: un límite temporal puede reintentarse,
el agotamiento del cupo local, los 500 y los 502 del contrato son definitivos.
Un 424 identifica una dependencia que requiere intervención.

``GET /metrics`` expone ``inference_provider_requests_total`` para los envíos
HTTP y ``inference_provider_tokens_total`` para los tokens de entrada y salida
comunicados por Jev. También se cuentan los tokens válidos si falla la
validación posterior de las respuestas. Los fallos se agrupan por código,
proveedor y, en las métricas de decisiones y latencia, por versión.
Los registros técnicos incluyen fecha UTC, proveedor, versión, latencia,
resultado, código e identificador devuelto en ``X-Request-ID``.

Pruebas
-------

La suite ordinaria utiliza ``httpx.MockTransport`` para Jev. Las pruebas
simuladas verifican el contrato y carecen de valor como métricas de calidad
del modelo::

    python -m pytest -q

Una vez autorizados los créditos, con la clave en el entorno, ejecuta desde
``inference`` la prueba que envía **una solicitud** con texto ficticio. Esta
prueba llama al adaptador en su propio proceso. Imprime la versión, la latencia,
el identificador de ejecución y los tokens comunicados::

    python -m pytest -q -s tests/test_live_providers.py -k jev --live-jev

El adaptador está verificado con mocks. La conexión real y cualquier medición
de coste o calidad de Jev quedan pendientes de credenciales y autorización.

Referencias oficiales
---------------------

El formato y las primitivas figuran en la `referencia de System One
<https://docs.typesafe.ai/api/system-one>`_. TypeSafe publica los identificadores
en su `catálogo de modelos <https://docs.typesafe.ai/models>`_ y describe los
límites temporales en su `guía de errores <https://docs.typesafe.ai/api/errors>`_.
