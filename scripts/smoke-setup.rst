Prueba del recorrido completo
============================

Integra primero los PR de ranking y adaptador Laya. Esta prueba usa únicamente
cuentas y un PDF sintéticos; no utiliza CV reales, claves locales ni los volúmenes
de la instalación de desarrollo. No publica puertos. Las contraseñas de este
Compose son datos sintéticos para este entorno aislado.

Comprueba subida y descarga del PDF con enlace firmado, solicitud idempotente,
análisis del worker, lectura del ranking, persistencia de la decisión humana y
retiro del consentimiento. Al terminar elimina su PDF y postulación y cierra su
vacante. Las dos cuentas sintéticas permanecen hasta eliminar el entorno.

Proveedor básico
----------------

Desde la raíz de Worksy, con Docker en ejecución::

    docker build -t plataforma-empleo/minio:RELEASE.2025-10-15T17-29-55Z infra/minio
    docker compose -f scripts/compose.smoke.yml up -d --build
    docker compose -f scripts/compose.smoke.yml --profile tools run --rm smoke

El resultado es JSON y el proceso termina con código 0 si pasó. Un error termina
con código 1 y el paso que falló. La prueba crea datos; ejecútala contra desarrollo
o contra este entorno separado. También puede ejecutarse con Python y httpx::

    python scripts/smoke_screening.py --api-url http://localhost:8080 --provider baseline

En ese caso, el equipo que ejecuta el script debe poder acceder al host que
``STORAGE_PUBLIC_ENDPOINT`` usa para los enlaces firmados.

Alternativa con los JAR compilados localmente
--------------------------------------------

Si Docker tarda descargando las dependencias de Maven, puedes aprovechar la caché
local. Compila los JAR y utiliza el archivo adicional de Compose. En PowerShell::

    Push-Location backend
    .\mvnw.cmd -pl api,worker -am package -DskipTests
    Pop-Location
    docker compose -f scripts/compose.smoke.yml -f scripts/compose.prebuilt.yml up -d --build
    docker compose -f scripts/compose.smoke.yml -f scripts/compose.prebuilt.yml --profile tools run --rm smoke

En Linux usa ``./mvnw`` desde backend. Esta alternativa empaqueta los JAR de
``backend/api/target`` y ``backend/worker/target``; vuelve a compilarlos si cambias
el código Java. No sustituye la ejecución de las pruebas del backend en CI.

Laya con pesos reales
--------------------

Construye primero la imagen CPU desde un checkout de Laya::

    docker build -t worksy-laya-cpu:review RUTA_AL_CHECKOUT_LAYA

Si Docker rechaza archivos de Windows marcados como reparse points, construye
desde un archivo Git. Con ambos repositorios en el mismo directorio padre::

    git -C ..\laya archive --format=tar --output=../laya-build-context.tar HEAD
    cmd /c "docker build -t worksy-laya-cpu:review - < ..\laya-build-context.tar"

La primera ejecución descarga los pesos multilingües y los conserva en el volumen
``worksy-smoke_laya-model-cache``. La revisión está fijada en Compose; si cambias
el checkpoint, cambia también el identificador de versión. En PowerShell::

    $env:SMOKE_PROVIDER = 'laya'
    $env:SMOKE_LAYA_BASE_URL = 'http://laya:8000'
    docker compose -f scripts/compose.smoke.yml --profile laya up -d --build
    docker compose -f scripts/compose.smoke.yml logs -f laya

Espera a que Laya termine la descarga y la precarga. Sal de los registros con
Ctrl+C y ejecuta la prueba::

    docker compose -f scripts/compose.smoke.yml --profile tools run --rm smoke

Si usaste los JAR locales, conserva también ``-f scripts/compose.prebuilt.yml``
en los comandos de arranque y ejecución de Laya.

El script exige que la solicitud use el proveedor indicado. Un fallo de Laya
no puede pasar como un resultado baseline. El resultado incluye modelo,
puntuación, confianza y tiempo de análisis. El tiempo incluye cola, extracción y
consulta a inferencia; no es un benchmark aislado del modelo. Un único CV verifica
el recorrido técnico, no demuestra exactitud del modelo ni su calibración.

Cerrar el entorno
-----------------

Estos comandos eliminan exclusivamente los contenedores y volúmenes del proyecto
de prueba, incluido el caché del modelo si se usa ``--volumes``::

    docker compose -f scripts/compose.smoke.yml --profile laya --profile tools down

Sin ``--volumes`` se conservan los pesos para repetir la prueba. El Compose de
desarrollo en ``infra/docker-compose.yml`` tiene otro nombre de proyecto y no se
modifica con este comando.
Evaluación por requisito y revisión humana
-----------------------------------------

En una vacante de empresa, elige **Requisito ponderado** al configurar el
criterio. Escribe el nombre de la competencia, una pregunta afirmativa, la
descripción y la evidencia profesional que buscará el equipo. Indica su peso y
si es obligatorio. Para experiencia se puede indicar un mínimo de meses con esa
competencia. Publica la oferta con las condiciones del puesto completas.

Con otra cuenta sintética, activa el consentimiento y postula con un PDF que
contenga «Tengo tres años de experiencia desarrollando aplicaciones Java».
Como reclutador solicita la preselección en la vacante y abre el ranking. En
**Ver evidencia** se muestran la opción y confianza del proveedor, los pasajes
literales, las posiciones en el texto extraído y la evaluación por requisito.
Registra una valoración con su justificación y una decisión. Vuelve a abrir la
ficha para encontrar ambas en **Historial del equipo**, con autor y fecha.

La fórmula ``requirements-v2`` asigna 1 a cumple, 0,5 a parcial y 0 a no
cumple. Multiplica cada valor por el peso del requisito y divide la suma de esos productos entre la suma de
pesos de los requisitos evaluables. La cobertura divide este último peso
entre el peso total. El peso lo fija la empresa. Un requisito sin evidencia
reduce la cobertura y queda fuera de la primera división. Si todos están
pendientes, la compatibilidad es nula. Un obligatorio pendiente, una duda
documental o una respuesta de baja confianza requieren revisión. En vacantes
mixtas, las preguntas clásicas se conservan como información complementaria.
Las vacantes exclusivamente clásicas conservan la media ``choice-mean-v1``.

El worker envía el CV y la descripción a FastAPI y utiliza el proveedor
configurado en ``SCREENING_PROVIDER``. Para cada requisito contrasta la respuesta
documental del modelo con pasajes literales. Se buscan los términos del nombre
en una misma frase. Sinónimos, otros idiomas o un PDF con un orden de lectura
complejo pueden dejar un requisito pendiente. El límite es de tres pasajes
de 480 caracteres por requisito. Si se excede, el resultado queda pendiente.
La huella corresponde al texto extraído y las posiciones usan unidades UTF-16.
La pantalla permite consultar el PDF original. Baseline es una referencia léxica
y deja los requisitos estructurados pendientes de revisión.

Con Docker, JDK 21 y la imagen de Laya indicados en esta guía, ejecuta desde
la raíz del repositorio en PowerShell::

    Push-Location backend
    .\mvnw.cmd -pl api,worker -am package -DskipTests
    Pop-Location
    $env:SMOKE_PROVIDER = 'laya'
    $env:SMOKE_LAYA_BASE_URL = 'http://laya:8000'
    $stack = @('-p','worksy-rubrica-local','-f','scripts/compose.smoke.yml','-f','scripts/compose.prebuilt.yml','--profile','laya','--profile','tools')
    docker compose @stack up -d --build api screening-worker laya
    docker compose @stack run --rm --build smoke python /bench/smoke_screening.py --api-url http://api:8080 --provider laya --contexts
    docker compose @stack down

Con los pesos ya presentes en el volumen ``worksy-smoke_laya-model-cache``,
define ``SMOKE_LAYA_CACHE`` con ese nombre y ``SMOKE_HF_OFFLINE=1`` antes de
arrancar. Para una sola prueba, sustituye ``--contexts`` por ``--structured``.
El proveedor Jev se puede habilitar de forma explícita como indica
``inference/jev-setup.rst``. La prueba funcional utiliza exclusivamente Laya o
Baseline y genera sus propios datos.

La migración V24 añade columnas opcionales y un historial independiente.
Para desactivar el cálculo nuevo, detén la creación de requisitos ponderados y
conserva la API y el worker compatibles con ese tipo mientras haya vacantes
que lo utilicen. Se pueden revertir las escrituras nuevas sin borrar historiales
ni recalcular resultados publicando nuevas vacantes con criterios clásicos.
