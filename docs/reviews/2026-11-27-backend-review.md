# Revisión completa del backend de Splitranch (`apps/api`, migraciones, `supabase/`, `infra/render.yaml`)

Fecha: 2026-11-27

> **Estado (2026-11-27):** el plan de acción inmediato está resuelto: C1 (`aaece66`), C2/C3 (`c5e9e68`), C4 (`1af9c4b`) y S1 (`2873fc1`). Cada hallazgo corregido lleva una nota **✅ Corregido** con lo que se hizo. El plan de corto plazo también está resuelto: P1 (`cfa504c`), C5 (`2556cf7`), S3/S4 (`5f49e55`), código muerto y B1 (`2e72b29`, `35aa245`) y B3 (sin commit al escribir esto). Mejora continua (2026-11-28): P2, P4/B6 (migración 0013, aplicada en la nube), B7, P3, B4 y S5 hechos, todos sin commit. S2 y C6 no se hacen; cada uno tiene una nota con el motivo. Fuera de la tabla: B5 y el test del fallo del commit al borrar la cuenta hechos, B2 no se hace (nota con el motivo) y P5 quedó resuelto con S1. **La revisión queda cerrada**; falta hacer commit de todo lo que dice "sin commit".

## Resumen ejecutivo
El backend está en muy buen estado. Las capas están bien separadas, la entrada se valida de forma estricta, todo el dinero va en enteros, la paridad con el dominio TS está cubierta por vectores y la autenticación es sólida. ruff, mypy y pytest pasan sin errores. No encontré ningún hallazgo crítico ni ningún IDOR: todas las consultas de los repositorios filtran por `group_id` y quien no es miembro, o ya salió, recibe 404.

Lo más relevante:
- **Una carrera de concurrencia** puede dejar a un miembro que salió con saldo distinto de cero y bloqueado para siempre.
- **Varios 500** con entradas que son solo espacios.
- **Una consulta por gasto** al listar gastos (N+1).
- **Una caída del endpoint de claves JWKS** de Supabase se traduce en 401 masivos en lugar de 503.

Nota: la migración 0012 ya no estaba en stage. Está commiteada (5b2f4d9) y el árbol estaba limpio, así que la revisé como código commiteado.

## Resultados de las herramientas
- `uv run ruff check .`: sin errores. `ruff format --check`: los 100 archivos ya están formateados.
- `uv run mypy` (strict): sin problemas en 61 archivos.
- `uv run pytest -q` (con pgserver, sin `TEST_DATABASE_URL`): **183 pasados** en 55 s.

Verifiqué con Context7 el uso de psycopg `prepare_threshold=None` con el pooler, que es correcto, y la tabla de conflictos de locks de fila de PostgreSQL. El comportamiento de PyJWT `PyJWKClient` (2.15.1) lo verifiqué leyendo el código instalado.

---

## Hallazgos

### Seguridad

**S1. Media. Una caída o lentitud de JWKS se convierte en 401 y serializa todas las peticiones.** (`core/security.py:53-59, 74-75`)
- **Problema:** cuando la caché de claves caduca (cada 600 s), `PyJWKClient` vuelve a descargar las claves con un timeout de 5 s y bajo un `RLock` global. Si falla, lanza `PyJWKClientConnectionError` (subclase de `PyJWKClientError`), que el código convierte en `401 "Unknown signing key"`. No hay caché de reserva ("stale-on-error").
- **Impacto:** con Supabase Auth caído o lento, todas las peticiones esperan en cola 5 s cada una y acaban en 401. El móvil refresca el token, reintenta y vuelve a recibir 401.
- **Fix:**
  - Capturar `PyJWKClientConnectionError` antes y devolver 503.
  - Conservar el último juego de claves válido aunque haya caducado.
  - Precargar las claves al arrancar (lifespan).
- **✅ Corregido (`2873fc1`):**
  - `ResilientJWKClient` (subclase de `PyJWKClient` que solo sobreescribe `fetch_data`) sirve el último juego de claves bueno durante una caída, hasta `JWKS_MAX_STALE_SECONDS` (por defecto 6 h). Lo vuelve a cachear un `lifespan`, así que solo se reintenta una vez cada 10 min.
  - Sin claves que servir, `PyJWKClientConnectionError` da `503 auth_unavailable` con `Retry-After: 30`, y durante 5 s los fallos responden al instante en vez de esperar el lock.
  - Un `kid` desconocido sigue dando 401.
  - Precarga en el `lifespan` de `main.py`; si falla, solo se registra y la API arranca igual.
  - Tests: `tests/unit/test_jwks_refetch.py` (caída, límite de antigüedad, fallo rápido, precarga) y `test_unreachable_jwks_is_503_not_401` en `test_app_basics.py`.

**S2. Baja. El rol de runtime es dueño de las tablas.** (`infra/README.md:21-23`, `migrations/.../0006:65-72`)
- **Problema:** `split_api` ejecuta tanto las migraciones (`DATABASE_URL_SESSION`) como la API, así que es dueño de `app.history`. El `REVOKE UPDATE, DELETE` sobre el dueño es reversible por él mismo, y además puede hacer `ALTER TABLE ... DISABLE TRIGGER history_append_only`.
- **Impacto:** si se compromete la API, la garantía de "append-only" no aguanta.
- **Fix:** usar un rol propietario solo para migraciones y otro de runtime sin ownership.
- **⏸️ No se hace por ahora (decidido 2026-11-28):** la ganancia es chica para lo que cuesta.
  - **Qué protege:** con las credenciales de la API, un atacante ya puede leer y modificar con `UPDATE` y `DELETE` todos los gastos, pagos, miembros y grupos, porque ese es el trabajo del rol de runtime. Separar el propietario solo protege `history` (que no se pueda deshabilitar el trigger ni darse permisos de vuelta). O sea, conserva el rastro de auditoría, pero no evita el daño.
  - **Lo que costaría:** dos roles y dos contraseñas en Supabase, cambiar las variables en Render (`DATABASE_URL` con un rol y `DATABASE_URL_SESSION` con el otro), `ALTER DEFAULT PRIVILEGES` para que cada tabla nueva quede con permisos para el rol de runtime, transferir el ownership de las tablas actuales y revisar los `GRANT` y `REVOKE` de 0006. Todo eso son pasos manuales en la nube con riesgo de dejar la API sin permisos en un deploy.
  - **Hoy ya hay:** credenciales solo en Render y en `.env` local, un rol sin acceso a los esquemas de Supabase, RLS sin políticas y un trigger append-only, que frena un `UPDATE` accidental desde el código.
  - **Cuándo revisarlo:** si `history` pasa a tener valor legal o de soporte (disputas entre miembros), si otro servicio o persona se conecta a la base, o si se pasa a un plan de Supabase con más gente con acceso.

**S3. Baja. `X-Request-ID` del cliente se usa sin validar.** (`main.py:84`)
- **Problema:** el valor se refleja en la respuesta, en los logs y en Sentry sin límite de longitud ni de formato.
- **Fix:** aceptar solo `^[A-Za-z0-9-]{1,64}$` y, si no cumple, generar uno nuevo.
- **✅ Corregido (`5f49e55`):** `main.py` valida el header con `REQUEST_ID_PATTERN.fullmatch`; si falta o no cumple, usa `uuid4().hex`. Tests: `test_valid_request_id_is_echoed` y `test_invalid_request_id_is_replaced` (65 caracteres, espacios, `_` y `.`, `<script>`, `;`, vacío). La app no manda este header.

**S4. Baja. No se comprueba `is_anonymous` en el token.** (`core/security.py:93`)
- **Problema:** solo se mira `role == "authenticated"`. La protección depende de que `enable_anonymous_sign_ins=false` esté igual en el proyecto cloud.
- **Fix:** rechazar también tokens con `claims.get("is_anonymous")` verdadero.
- **✅ Corregido (`5f49e55`):** `TokenVerifier.verify` rechaza con 401 cualquier `is_anonymous` que no sea ausente o `false` (falla cerrado: también `"true"`, `1` o `null`). Tests en `test_auth.py`. Documentado en `docs/08-security-and-privacy.md`.

**S5. Baja. `/v1/openapi.json` sigue público en producción.** (`main.py:45`)
- **Problema:** solo se desactiva `/docs`.
- **Fix:** si no lo usa nadie en prod, ponerlo en `None` con `APP_ENV=prod`.
- **✅ Corregido (sin commit):** con `APP_ENV=prod`, `openapi_url` y `docs_url` son `None` (verificado en Context7: `None` apaga el schema y las UIs). Nadie lo usa en prod: `scripts/export_openapi.py` y el job `api-contract` llaman a `app.openapi()` directamente, que sigue funcionando; el OpenAPI exportado sale idéntico. Tests: `test_prod_serves_no_schema_or_docs` (404 en `/v1/openapi.json` y `/v1/docs`, y `app.openapi()` con las rutas) y `test_non_prod_serves_the_schema`.

### Correctitud

**C1. Media (confirmado por traza). Carrera entre salir del grupo y crear gasto o pago.** (`use_cases/expenses.py:352-391`, `use_cases/payments.py:107-129` frente a `use_cases/groups.py:433-440`)
- **Problema:** `create_expense` y `record_payment` comprueban que los miembros están activos con un SELECT sin lock y no bloquean el grupo. `leave_group` bloquea el grupo y el miembro con `FOR UPDATE` y calcula el saldo.
- **Escenario:**
  1. La petición A resuelve los miembros activos (incluida Ana).
  2. Ana sale: su saldo está a 0 y hace commit.
  3. El INSERT de A espera en el `FOR KEY SHARE` de la FK (verificado en Context7: entra en conflicto con `FOR UPDATE`) y después pasa, porque la fila sigue existiendo.
- **Impacto:** Ana queda `left` con saldo distinto de cero. El gasto no se puede editar ni borrar (`_require_no_left_members` devuelve `409 member_left`) y no se le pueden registrar pagos ("Both members must be active"). Solo se arregla tocando la BD a mano.
- **Fix:** en crear, editar y borrar gastos y en registrar pagos, empezar con `SELECT ... FROM groups WHERE id=? FOR SHARE` (o `FOR KEY SHARE` sobre los miembros implicados) antes de validar. Así se serializa con el `FOR UPDATE` de la salida del grupo.
- **✅ Corregido (`aaece66`):** `lock_group_for_balance_write` (`use_cases/common.py`) toma el grupo `FOR SHARE` al inicio de `create_expense`, `update_expense`, `delete_expense` y `record_payment`, antes de validar a los miembros. Si el grupo se borró durante la espera, responde 404. Test con dos conexiones y datos commiteados: `tests/integration/test_concurrency.py`; sin el fix reproduce el escenario de arriba.

**C2. Media (confirmado por traza). Nombres o descripciones de solo espacios provocan un 500.**
- **Dónde:** `groups.py:112` (crear grupo), `rules.py:64` y `rules.py:108-109` (crear y renombrar categoría), `expenses.py:368` y `expenses.py:553-554` (descripción del gasto).
- **Problema:** `min_length=1` acepta `"   "`, `.strip()` lo deja en `""` y el CHECK `char_length BETWEEN 1 AND …` falla. El `IntegrityError` no se captura y acaba en `internal_error` 500.
- **Fix:** usar un tipo común `NonBlank = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]` en los schemas y quitar los `.strip()` repartidos por los use cases.
- **✅ Corregido (`c5e9e68`):** `NonBlank` en `schemas/common.py`. Lo usan el nombre del grupo (incluido `confirm_name`), el nombre de la categoría, la `keyword` del preset, la descripción del gasto, `display_name` y la nota de la disputa; se quitaron los `.strip()` manuales. La keyword en blanco ahora da `422 validation_error` (antes `invalid_keyword`, quitado de `docs/04-api.md`). Tests: `tests/integration/test_blank_input.py`.

**C3. Media. `update_group` no recorta el nombre y el grupo puede quedar imposible de borrar.** (`use_cases/groups.py:175-181` frente a `groups.py:220`)
- **Escenario:** un `PATCH {name: "Piso "}` guarda `"Piso "`. Al borrar, `confirm_name.strip()` produce `"Piso"`, que no es igual a `"Piso "`, y se responde 422 para siempre. También se acepta un nombre `"   "`.
- **Fix:** el mismo de C2, más comparar contra el nombre ya normalizado.
- **✅ Corregido (`c5e9e68`):** el `PATCH` guarda el nombre recortado y `delete_group` compara contra `group.name.strip()`, así que los grupos guardados antes con espacios (`"Piso "`) se pueden borrar. Test: `test_padded_group_name_can_still_be_deleted`.

**C4. Media. Borrar el grupo ignora los pagos `disputed`.** (`use_cases/groups.py:196-198`, `use_cases/balance.py:61`)
- **Problema:** `_open_balances` solo mira `pending`, que solo incluye `sent`. La spec (docs/03 §5) exige que "no payment is waiting", y salir del grupo sí cuenta `sent` y `disputed`.
- **Fix:** contar `sent` y `disputed`, igual que en `_open_position`.
- **✅ Corregido (`1af9c4b`):** `_waiting_payments` (`use_cases/groups.py`) cuenta `sent` y `disputed` y la usan tanto borrar el grupo como salir del grupo y borrar la cuenta. `docs/03-business-rules.md` lo dice explícitamente. Test: `test_delete_group_waits_for_sent_and_disputed_payments`.

**C5. Baja. Las violaciones de índices únicos dan 500 bajo concurrencia.** (`rules.py:65-81`, `rules.py:181-185`, `expenses.py:344-391`)
- **Problema:** el patrón "comprobar y luego insertar" en categorías y presets tiene carrera; el segundo choca con el índice único y devuelve 500. En una creación idempotente concurrente con el mismo id, el segundo recibe `409 id_conflict` en lugar de 200.
- **Fix:** capturar `IntegrityError` dentro de un `begin_nested` y devolver el 409 correspondiente. En el caso del id, volver a leer y repetir la comprobación de mismo payload.
- **✅ Corregido (`2556cf7`):** en `rules.py`, crear o renombrar una categoría y crear un preset escriben dentro de `_unique_as_conflict`: un SAVEPOINT que traduce el índice único violado (`uq_categories_group_name`, `uq_category_presets_group_keyword`, leído de `diag.constraint_name` de psycopg) a `409 category_exists` o `preset_exists`. Cualquier otra violación se propaga. En `create_expense` y `record_payment`, si el INSERT choca, `_replay_create` vuelve a leer el registro: con el mismo payload devuelve 200, si no `id_conflict`. Tests de carrera en `test_concurrency.py`: la primera escritura queda sin commit y la segunda espera en el índice (con el código anterior fallan 5 de 6).

**C6. Baja. `delete_account` hace una llamada HTTP con locks abiertos.** (`use_cases/account.py:34-44`)
- **Problema:** con la transacción abierta y `FOR UPDATE` sobre todos los grupos del usuario, se llama a Supabase Admin (timeout de 10 s). Durante ese tiempo bloquea gastos y pagos de esos grupos y ocupa una conexión del pooler.
- **Nota:** es un diseño aceptado (docs/03), pero conviene bajar el timeout a unos 3 s.
- **⏸️ No se hace (decidido 2026-11-28):** bajar el timeout empeora el caso que más importa.
  - **El riesgo:** si Supabase tarda, cortar a los 3 s hace más probable que el usuario quede borrado en Supabase mientras nosotros hacemos rollback de la anonimización. Reintentar es seguro, porque `delete_user` trata el 404 como éxito y el access token sigue sirviendo hasta que vence. Pero ya no hay refresh token: si el usuario no reintenta antes de que venza, al volver a entrar con Google se crea otro usuario de Auth y los datos viejos quedan sin anonimizar.
  - **El costo actual:** el lock afecta solo los grupos de quien borra su cuenta, en una operación rara, y Supabase suele responder en menos de 1 s. El peor caso de 10 s bloquea gastos y pagos de esos grupos un rato y no rompe nada.
  - **Si algún día molesta:** la solución de fondo no es el timeout. Es soltar los locks antes de llamar a Supabase, o marcar la cuenta como "borrándose" y completar la anonimización en el siguiente request.

**Paridad del dominio:** `allocate`, `resolve_shares`, `compute_balances` y `settle` en Python reflejan el código TS: mismo desempate por posición, mismo tratamiento de `personal` y rechazo de duplicados. Los vectores pasan en ambos lados. No hay problemas de redondeo.

### Performance

**P1. Media. N+1 al listar gastos.** (`use_cases/expenses.py:442` → `to_read` → `_stored_shares`, `expenses.py:144-149`)
- **Problema:** se hace una consulta de shares por gasto. Con `limit=200` son 201 viajes al pooler.
- **Fix:** una sola llamada `erepo.shares_for(session, gid, [e.id for e in rows])` y pasar las shares a `to_read`. El repositorio ya acepta varios ids.
- **✅ Corregido (`cfa504c`):** `list_expenses` carga las shares de la página con una sola llamada a `shares_for` y se las pasa a `to_read(..., shares=...)`. Test: `test_list_loads_shares_in_one_query` cuenta las consultas con 2 y con 6 gastos (antes 9 y 13; ahora iguales).

**P2. Media (a medio plazo). El saldo carga todo el historial en cada petición.** (`use_cases/balance.py:33-68`)
- **Problema:** carga todos los gastos vivos y todas sus shares en Python cada vez. También se recalcula en salir del grupo, borrar el grupo y borrar la cuenta (una vez por grupo). Como no hay periodos, crece sin límite.
- **Fix:** calcular pagado y debido con `SUM ... GROUP BY member_id` en SQL y seguir usando `settle` del dominio sobre los netos.
- **✅ Corregido (sin commit):** `repositories/balance.py` `paid_and_owed` suma en una sola consulta (`UNION ALL` de gastos pagados, shares, y pagos confirmados de ambos lados, con `GROUP BY member_id`) y devuelve una fila por miembro. Excluye gastos borrados y personales. `compute_group_balance` arma los `Balance` en el orden canónico de miembros, suma los pagos `sent` para las sugerencias y sigue usando `settle` del dominio. El balance pasa de 5 consultas que traían todas las filas a 3 que traen una fila por miembro (más los pagos `sent`). No hace falta índice nuevo: cada parte filtra por `group_id`, primera columna de un índice existente. Se quitó `member_net`, que no se usaba. Tests: `test_sql_balance_matches_the_domain` compara contra `compute_balances` y `settle` sobre los mismos datos (gasto borrado, gasto personal y pagos `confirmed`, `sent`, `disputed` y `cancelled`); falla si se deja de excluir lo personal. `test_balance_reads_one_row_per_member` comprueba que el número de consultas no crece con los gastos.

**P3. Baja. Consultas sobrantes al editar o borrar un gasto.**
- `update_expense` y `delete_expense` construyen `to_read` (que consulta las shares) solo para `current_body`, aunque la versión coincida (`expenses.py:507`, `:589`). Mejor construirlo solo cuando hay conflicto.
- `_require_no_left_members` hace un `get_member` por cada miembro (`expenses.py:256-259`). Mejor usar una sola consulta con `IN`.
- **✅ Corregido (sin commit):** `check_version` recibe `current_body` como función y solo la llama si la versión no coincide (gastos y pagos). `_require_no_left_members` lee los miembros activos del grupo en una sola consulta y compara conjuntos. Test: `test_delete_queries_do_not_grow_with_members` (borrar un gasto de 1 miembro y uno de 3 hace las mismas consultas). Los tests del 412 con cuerpo y de `member_left` siguen pasando. Quedan lecturas repetidas de shares en `_revision` y en el cálculo de a quién notificar, fuera de este ítem.

**P4. Baja. El índice de la lista de gastos no cubre el orden real.** (`models/expenses.py:46`)
- **Problema:** el índice es `(group_id, expense_date DESC, id DESC)`, pero la consulta ordena por `expense_date, created_at, id` y filtra `deleted_at IS NULL`.
- **Fix:** un índice parcial `(group_id, expense_date DESC, created_at DESC, id DESC) WHERE deleted_at IS NULL`.
- **✅ Corregido (sin commit, migración 0013):** `ix_expenses_group_live_date` reemplaza a `ix_expenses_group_date_id`. Ninguna lectura por grupo incluye gastos borrados (un gasto suelto se lee por clave primaria), así que el índice viejo sobraba. Se crea dentro de la transacción de la migración porque la tabla es chica. Modelo y `docs/02-data-model.md` actualizados. Test: `test_list_reads_the_live_index_in_order` hace `EXPLAIN` de la consulta real de la lista y exige el índice nuevo y ningún `Sort`; con el índice viejo aparecería un `Incremental Sort`.

**P5. Baja.** Cada 10 minutos, una petición paga la descarga de JWKS (urllib, síncrona y bajo lock). Se resuelve con la precarga y el refresco de S1.
- **✅ Resuelto con S1 (`2873fc1`):** las claves se precargan al arrancar, y durante una caída `ResilientJWKClient` sirve las últimas buenas y reintenta una vez por `lifespan` en vez de en cada petición. Sigue pagándolo una petición cada 10 min cuando el endpoint responde bien, pero es una descarga corta. Un refresco en segundo plano necesitaría un hilo propio y no vale la pena.

**Sin problemas:**
- Pool de conexiones: 5+5 sobre el pooler, con `prepare_threshold=None` correcto.
- Las rutas y dependencias son `def` síncronas, así que van al threadpool y no hay bloqueos del event loop.
- La paginación por keyset está bien.

### Buenas prácticas

- **B1. Baja. Validaciones inalcanzables.** `require_active` y el `status != "left"` de `is_admin` nunca se activan, porque `get_group_actor` ya devuelve 404 a quien no está activo (`api/deps.py:88`, `use_cases/common.py:20-23`, `core/actor.py:25`). Lo mismo pasa con `can_edit`, cuya parte `actor.status == "active"` siempre es verdadera.
  - **✅ Corregido (`35aa245`):** se quitaron `require_active` (17 llamadas), `GroupActor.status`, la parte del estado en `is_admin` y en `can_edit`. El docstring de `GroupActor` deja escrito que solo `get_group_actor` lo construye y que los casos de uso no repiten el chequeo. Test nuevo: `test_former_admin_cannot_write_anything` (un ex admin recibe 404 en escrituras de grupo, invitaciones, miembros, categorías, gastos y pagos; falla si `get_group_actor` deja pasar a quien salió).
- **B2. Baja. Clamp duplicado.** Los routers ya limitan con `Query(ge=1, le=200)` y los use cases vuelven a hacer `max/min` (`expenses.py:434`, `payments.py:229`).
  - **⏸️ No se hace (decidido 2026-11-28):** el router valida la entrada HTTP y devuelve 422 si está fuera de rango. `clamp_limit` (ahora en `use_cases/pagination.py`, compartido) protege a quien llame al caso de uso sin pasar por el router, como los tests o un script. Es una línea, y quitarla haría que el caso de uso dependa de que siempre lo llame un router.
- **B3. Baja. Sin lifespan.** El `httpx.Client` de Expo no se cierra al apagar, el engine no hace `dispose` y no se precargan las claves JWKS (`main.py:30-115`).
  - **✅ Corregido (sin commit):** la precarga de JWKS ya estaba desde S1. Al apagar, el `lifespan` cierra lo que `create_app` creó: `engine.dispose()` y `ExpoPushClient.close()`, cada uno en un `try` con log `shutdown_close_failed`. Lo inyectado (los tests comparten un engine) no se toca. Uvicorn termina las peticiones en curso y sus `BackgroundTasks` de push antes del cierre. Tests en `tests/unit/test_lifespan.py`.
- **B4. Baja.** `/config` devuelve `features.push: False` fijo, aunque `push_enabled` sea verdadero, y tiene un parámetro `request` que no usa (`routers/system.py:28-33`).
  - **✅ Corregido (sin commit):** `features.push` devuelve `settings.push_enabled` y se quitó `request`. La app no lee `features` hoy, así que no cambia nada para ella. El OpenAPI no cambia (la respuesta es un `dict`). Test: `test_config_reports_the_push_setting`.
- **B5. Baja.** `_same_create` usa `except Exception` (`expenses.py:320`). Mejor limitarlo a `DomainError` y `AppError`.
  - **✅ Corregido (sin commit):** `except (DomainError, AppError)`. Un reparto que ya no se puede resolver (un miembro salió, la categoría se archivó) sigue siendo "no es el mismo gasto" (`id_conflict`). Cualquier otro error es un bug y ahora llega como 500 en vez de esconderse como 409. Test: `test_retry_does_not_hide_unexpected_errors`, que falla con el `except Exception` anterior.
- **B6. Baja.** Las funciones `app.*` de los triggers no fijan `SET search_path`. El advisor de Supabase lo marca como `function_search_path_mutable`.
  - **✅ Corregido (sin commit, migración 0013):** `ALTER FUNCTION ... SET search_path = ''` en `assert_expense_shares_sum`, `trg_expense_shares_sum` y `trg_history_append_only`. Ya calificaban cada tabla con `app.` y solo usan funciones de `pg_catalog`, que se busca siempre. Los tests de los triggers siguen pasando. Test: `test_0013_live_index_and_pinned_search_path`. El downgrade hace `RESET search_path` y recrea el índice viejo.
- **B7. Baja (migraciones).** 0012 hace DROP y ADD CHECK con `ACCESS EXCLUSIVE` y escaneo completo de la tabla. Hoy no importa por el tamaño. Para el futuro conviene `ADD CONSTRAINT ... NOT VALID` y después `VALIDATE CONSTRAINT`. Además, como `alembic upgrade head` corre en el build mientras la versión anterior sigue sirviendo, cada migración tiene que ser compatible con el código viejo (0012 lo es).
  - **✅ Hecho (sin commit):** pauta en `docs/02-data-model.md` § Migrations. Cuenta por qué cada migración tiene que funcionar con la release que está corriendo (Render migra en el build, y si el deploy falla la release anterior queda sobre el esquema nuevo), con lo que se puede y lo que no se puede hacer en una sola migración. Para tablas grandes explica `NOT VALID` + `VALIDATE`, `SET NOT NULL` con un `CHECK` previo, índices `CONCURRENTLY` y `lock_timeout`. Aclara que `env.py` corre todo el upgrade en una sola transacción, así que el `VALIDATE` tiene que ir en `autocommit_block()` o en otra migración. Locks verificados en la documentación de PostgreSQL vía Context7. No cambia código.

### Duplicación y código muerto

- **Código muerto:**
  - `repositories/expenses.py:192` `member_has_live_expenses`: sin uso.
  - `use_cases/notifications.py:277` `members_of`: sin uso.
  - `split_resolution.py:240-247` parámetro `allowed_members`: nadie lo pasa.
- **Duplicados:**
  - `_encode_cursor` y `_decode_cursor` están casi iguales en `expenses.py:406-417` y `payments.py:207-218`, junto con `DEFAULT_PAGE` y `MAX_PAGE`.
  - El `Literal` `PaymentStatus` está en `routers/payments.py:23` y `schemas/payments.py:11`.
- **Restos de "recurring":** ninguno en src, tests, openapi ni docs. 0012 está bien hecha y tiene downgrade.
- **✅ Corregido (`2e72b29`):** borrados `member_has_live_expenses`, `members_of` y el parámetro `allowed_members`. El cursor, `DEFAULT_PAGE` y `MAX_PAGE` viven en `use_cases/pagination.py` (`clamp_limit`, `encode_cursor`, `decode_cursor(cursor, parse)`); cada módulo solo define cómo leer su clave. El router de pagos importa `PaymentStatus` del schema. Test nuevo: `test_invalid_cursor_is_422` (gastos y pagos). El OpenAPI no cambia. `require_active` se quitó junto con B1.

### Tests (huecos)

Faltan tests para:
- ~~Concurrencia: salir del grupo frente a crear gasto o pago (C1).~~ ✅ Cubierto.
- ~~Entradas de solo espacios en grupo, categoría y descripción (C2 y C3).~~ ✅ Cubierto.
- ~~Borrar un grupo con un pago `disputed` (C4).~~ ✅ Cubierto.
- ~~Caída de JWKS, que debería dar 503 (S1).~~ ✅ Cubierto.
- ~~Número de consultas al listar gastos (P1).~~ Cubierto por `test_list_loads_shares_in_one_query`.
- ~~Fallo del commit después de borrar el usuario en Supabase (`account.py:53-58`).~~ ✅ Cubierto por `test_commit_failure_after_auth_delete_is_logged_and_retryable`: solo con el `FakeAuthAdmin` en memoria (los settings de test no tienen clave de Supabase, así que no se toca ningún usuario real) y la base de test. Comprueba el log `account_delete_commit_failed` con el id hasheado, que los datos de la app quedan sin cambios y que un reintento con el mismo token termina de borrar la cuenta (para Supabase, el usuario ya borrado es un 404, que se trata como éxito).
- ~~Violaciones de unicidad concurrentes en categorías y presets (C5).~~ Cubierto en `test_concurrency.py`.

---

## Lo que está bien hecho
- **JWT:** solo algoritmos asimétricos, `exp`, `iss`, `aud` y `sub` obligatorios, `kid` acotado, cooldown contra `kid` aleatorios y tokens de cuentas borradas rechazados (`account_deleted`).
- **Aislamiento entre grupos:** 404 para quien no es miembro o salió, FKs compuestas por `group_id`, trigger diferido que exige que la suma de shares cuadre, RLS sin políticas y esquema `app` no expuesto.
- **Ids generados por el cliente:** idempotencia con comparación del payload, y una colisión entre grupos da 409 sin revelar el otro grupo.
- **Validación:** Pydantic estricto con `extra=forbid`, dinero en enteros acotados y unión discriminada en `split_type`.
- **Concurrencia de ediciones:** bloqueo optimista con `If-Match` obligatorio (428/412), `FOR UPDATE` en gastos y pagos, e índice parcial de un solo admin.
- **Errores y privacidad:** errores en formato problem+json uniforme, sin fugas internas, logs con el id de usuario hasheado y Sentry sin PII.
- **Notificaciones:** se envían después del commit y nunca rompen la petición.

## Plan de acción priorizado

| Fase | Ítem | Esfuerzo | Estado |
|---|---|---|---|
| Inmediato | C1: lock `FOR SHARE` del grupo en crear, editar y borrar gastos y en registrar pagos, más un test de concurrencia | M | ✅ `aaece66` |
| Inmediato | C2/C3: tipo `NonBlank` con `strip_whitespace` en los schemas; quitar los `.strip()` manuales; tests | S | ✅ `c5e9e68` |
| Inmediato | C4: borrar el grupo exige que no haya pagos `sent` ni `disputed` | S | ✅ `1af9c4b` |
| Inmediato | S1: JWKS con 503 ante fallo de conexión, caché de reserva y precarga en lifespan | M | ✅ `2873fc1` |
| Corto plazo | P1: cargar las shares en una sola consulta al listar gastos | S | ✅ `cfa504c` |
| Corto plazo | C5: capturar `IntegrityError` y devolver 409 en categorías, presets y creación idempotente | S | ✅ `2556cf7` |
| Corto plazo | S3 y S4: validar `X-Request-ID` y rechazar `is_anonymous` | S | ✅ `5f49e55` |
| Corto plazo | Código muerto y duplicados (helper de cursor, `members_of`, `member_has_live_expenses`, `allowed_members`, `require_active`) | S | ✅ `2e72b29`, `35aa245` |
| Corto plazo | B3: lifespan que cierre el cliente de Expo y libere el engine | S | ✅ sin commit |
| Mejora continua | P2: saldo agregado en SQL | M | ✅ sin commit |
| Mejora continua | S2: separar el rol propietario del rol de runtime | M | ⏸️ No se hace (ver S2) |
| Mejora continua | P4 y B6: índice parcial de la lista y `SET search_path` en las funciones (una migración) | S | ✅ sin commit (0013, aplicada en la nube el 2026-11-28) |
| Mejora continua | B7: pauta de migraciones con `NOT VALID` + `VALIDATE` y compatibles con la versión anterior | S | ✅ sin commit |
| Mejora continua | P3, C6, B4, S5: ajustes menores | S | ✅ P3, B4, S5 sin commit; ⏸️ C6 no se hace |
