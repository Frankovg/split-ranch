# Revisión completa del frontend de Splitranch (`apps/mobile` + `packages/domain`)

Fecha: 2026-11-27

## Resumen ejecutivo
El frontend está en muy buen estado. Las capas están bien separadas, el dinero se maneja siempre en céntimos enteros con `@split-ranch/domain`, la sesión va cifrada, el login con Google usa nonce y ya hay caché con TanStack Query persistida. Ningún hallazgo es crítico. Hay tres de severidad alta, todos de correctitud en uso real: al editar un gasto se pueden pisar los cambios de otro miembro, sin conexión la app esconde los datos guardados detrás de una pantalla de error, y cerrar sesión sin red no hace nada. El resto son ajustes menores, código duplicado o muerto, y tests que faltan en lógica que hoy vive dentro de los componentes.

No había cambios sin commitear: `git status` está limpio y la rama va 3 commits por delante de `origin/main`. Revisé el código tal como está en HEAD.

## Resultados de typecheck, tests y lint
| Comando | Resultado |
|---|---|
| `pnpm --filter @split-ranch/mobile typecheck` | OK |
| `pnpm --filter @split-ranch/mobile test` | OK: 19 ficheros, 114 tests |
| `pnpm --filter @split-ranch/domain typecheck` | OK |
| `pnpm --filter @split-ranch/domain test` | OK: 3 ficheros, 66 tests (con vectores de paridad) |
| `pnpm --filter @split-ranch/mobile lint` | OK, sin avisos (usa el `eslint.config.mjs` de la raíz) |

## Hallazgos

### Seguridad
1. **Media. Permisos Android de más.** En el `AndroidManifest.xml` generado (`android/` no está en git) aparecen `SYSTEM_ALERT_WINDOW` y `READ/WRITE_EXTERNAL_STORAGE`, que vienen de la plantilla por defecto de Expo. La app no los usa, y Play Store marca `SYSTEM_ALERT_WINDOW`. Fix: añadir `android.blockedPermissions` con esos tres en `app.config.ts:40`. Verificado con Context7 (Expo).
   - ✅ **Hecho (2026-11-30).** `android.blockedPermissions` en `app.config.ts` con `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE` y `WRITE_EXTERNAL_STORAGE`; ninguna dependencia usa almacenamiento compartido. `expo config --type introspect` confirma que el manifest los marca con `tools:node="remove"` y deja solo `INTERNET` y `VIBRATE`. Es un cambio nativo: con la política `fingerprint` da un `runtimeVersion` nuevo y requiere un build nuevo (no llega por EAS Update).
2. **Baja. El caché de un grupo abandonado o borrado sigue guardado.** `api.ts:221-255`: al salir de un grupo o borrarlo solo se invalidan `me` y `groups`. Los datos de `['group', id]` siguen en el MMKV cifrado hasta 24 h. Fix: llamar a `qc.removeQueries({ queryKey: queryKeys.group(groupId) })` en el `onSuccess`.
3. **Baja (a verificar). Clave de cifrado frágil.**
   - `storage.ts:43-53`: `encryptionKey ??=` guarda también una promesa rechazada. Si SecureStore falla una vez, la sesión queda inaccesible hasta reiniciar la app.
   - Con `allowBackup=true`, los ficheros MMKV se restauran en otro móvil pero la clave de SecureStore no. La app genera una clave nueva y abre los ficheros viejos con ella. No he comprobado qué hace MMKV en ese caso.
   - Fix: poner `encryptionKey = null` en el catch, y si el fichero no se puede leer, borrar la instancia y empezar de cero.
4. **Sin problemas en:**
   - Variables `EXPO_PUBLIC_*`: no hay secretos (`env.ts`).
   - JWT: se adjunta y se renueva una vez ante un 401 (`client.ts:58-67`).
   - Nonce de Google: obligatorio, rechaza si no coincide y no admite logins simultáneos.
   - Notificaciones: la URL del push se valida contra una lista de rutas permitidas (`routing.ts`).
   - Sentry: sin PII y con el id de usuario seudonimizado.
   - No hay tráfico en claro.

### Correctitud
5. **Alta. Al editar un gasto se pierden cambios ajenos.** `NewExpenseScreen.tsx:94-112` y `:217-233`, junto con `invalidation.ts:17`.
   - El formulario se inicializa una sola vez desde `expense`. Cuando la query del detalle se recarga (después de un 409 o al volver la app a primer plano), el prop `expense` pasa a la versión N+1 pero el estado del formulario se queda con los valores viejos.
   - Escenario: B cambia la descripción; A, que solo había tocado el importe, guarda. El diff se calcula contra la versión nueva: la descripción vieja de A "cambia" y se envía con `If-Match` de N+1. El cambio de B se revierte sin aviso.
   - Fix: guardar en estado la `expense` original con la que se abrió el formulario y calcular el diff y el `If-Match` contra ella. Ante un 409, ofrecer "recargar", que remonte el formulario con `key={expense.version}`.
   - ✅ **Hecho (2026-11-30).** `ExpenseForm` congela en estado la `expense` con la que se abrió; el diff, el `If-Match` del PATCH y el del DELETE van contra ella. Un `version_conflict` abre un diálogo con "Recargar", que vuelve a pedir el gasto y remonta el formulario con un `key` que solo cambia en esa recarga (no con `expense.version`, para que un refetch en segundo plano no borre lo que el usuario está editando). Claves nuevas `expenses.conflictTitle/conflictBody/conflictReload` en `es.ts` y `en.ts`; se quitó `expenses.conflict`.
6. **Alta. Sin red, la app esconde los datos guardados.** `lib/query/client.ts:14-23`, `GroupHomeScreen.tsx:53` y el mismo patrón en todas las pantallas.
   - No hay `onlineManager` conectado a NetInfo ni a expo-network, así que TanStack cree que siempre hay red.
   - Escenario: se abre la app sin conexión; el refetch de datos caducados falla tras 2 reintentos y `isError` pasa a true aunque haya `data`. La pantalla muestra `ErrorScreen` en lugar del caché persistido, que era justo para lo que existía.
   - Además, `docs/05:113-116` pide encolar los gastos creados sin conexión (mutations pausadas y persistidas, aviso "pendiente de sincronizar") y desactivar editar y borrar. Nada de eso está implementado.
   - Fix: conectar `onlineManager` con NetInfo o expo-network (verificado con Context7, TanStack Query v5). Mostrar `ErrorScreen` solo con `isError && !data`, y con datos un aviso pequeño de "sin conexión".
   - ✅ **6a hecho (2026-11-30).** Se instaló `expo-network` (58.0.6; **requiere recompilar el dev client**). `lib/query/online.ts` conecta `onlineManager` con `addNetworkStateListener` y lee el estado inicial con `getNetworkStateAsync`; un estado desconocido cuenta como online. Sin red, las queries se pausan, conservan el caché y se recargan al reconectar. Las pantallas muestran `ErrorScreen` solo con `isLoadingError` (en query-core es `isError && !hasData`), así que un refetch fallido deja ver los datos. `OfflineNotice` ("Sin conexión: puede que no veas los últimos cambios") aparece en `Screen` (y por tanto también en `LoadingScreen` y `ErrorScreen`) y en GroupHome, Groups, Insights, Search y Settle; Quick splits, privacidad y galería lo desactivan. Las mutations usan `networkMode: 'always'`, así que sin red fallan enseguida con el toast de siempre en lugar de quedar pausadas sin aviso. `NewExpenseScreen` no espera las reglas de reparto si su query está pausada. Tests en `online.test.ts`. Queda pendiente **6b** (cola de gastos sin conexión).
7. **Alta. Cerrar sesión sin red no hace nada.** `google.ts:173-174` y `SettingsScreen.tsx:29-36`.
   - Con supabase-js ≥2.119, `signOut({ scope: 'global' })` mantiene la sesión local si falla la llamada al servidor y devuelve el error (verificado con Context7). El código ignora ese `error`. Además, `unregisterDevice()` va antes y puede tardar hasta ~1 min con la API dormida en Render, sin ningún indicador de carga.
   - Fix: si `global` falla, usar `local` como respaldo o mostrar un toast. Añadir estado `busy` y un timeout a `unregisterDevice`.
   - Pregunta de diseño: ¿quieres que cerrar sesión en este móvil cierre también los demás dispositivos? Es lo que hace `global` hoy.
   - ✅ **Hecho (2026-11-30).** Decisión: se mantiene `global` (cierra todos los dispositivos). `signOut` (`google.ts`) revisa el `error`: si `global` falla, cae a `local`, así que este móvil siempre cierra sesión, y devuelve `{ allDevices }`. `SettingsScreen` deshabilita el botón mientras trabaja ("Cerrando sesión…"), limita `unregisterDevice` a 10 s con el nuevo `lib/with-timeout.ts` y avisa con un toast si los otros dispositivos no se cerraron, o con un error si el cierre falla. Claves nuevas `auth.signingOut/signedOutThisDeviceOnly/signOutFailed`. Tests de `signOut` (éxito, respaldo `local`, `local` sin reintento, fallo de Google) y de `withTimeout`; esto cubre la parte de "`signOut` con error" del punto 26.
8. **Media (a verificar). Abrir la app tocando una notificación.** `NotificationObserver.tsx:82-96`: `router.push` puede ejecutarse en el mismo commit en que se monta el `Stack`, es decir, antes de que el navegador esté listo. Fix: esperar a que `useRootNavigationState()?.key` exista, o usar `useLastNotificationResponse`.
   - ✅ **Cerrado sin cambios (2026-11-30).** Verificado: abrir la app tocando una notificación (en frío y en segundo plano) funciona en el móvil. El código ya sigue el patrón oficial de Expo para Expo Router (`getLastNotificationResponse` + `addNotificationResponseReceivedListener` + `router.push` en un `useEffect` del layout raíz, verificado con Context7), así que el riesgo era teórico. Si en el futuro se publica en iOS, Expo recomienda registrar el listener de respuestas a nivel de módulo; en Android no hace falta.
9. **Baja. El botón Reintentar del settle no recarga el grupo.** `SettleScreen.tsx:66-75`: si falla `group`, el reintento solo recarga `balance` y `payments`.
10. **Baja. En un gasto de solo lectura el importe se puede escribir.** `NewExpenseScreen.tsx:269-276`: `MoneyInput` no tiene prop `editable`. Guardar sí está deshabilitado.
11. **Sin problemas en:**
    - Idempotencia: id estable por formulario (`NewExpenseScreen.tsx:94`) y por sugerencia e importe en el settle (`SettleScreen.tsx:124-191`).
    - Parseo y formato del dinero: delegados al dominio.
    - Paginación: protegida durante el refetch.
    - Migraciones del store de Quick splits: encadenadas por versión.
    - Diferencia menor con el spec: el spec pide UUIDv7 (`docs/05:115`) y el código usa `randomUUID` (v4).

### Performance
12. **Baja. `Intl.NumberFormat` se crea en cada render para porcentajes.** Pasa en `PercentInput.tsx:19`, `GroupSettingsScreen.tsx:228`, `SplitRuleScreen.tsx:134,146` y `SplitTable.tsx:172`. El propio dominio cachea los formatters por coste en Hermes, y `dates.ts` también. Fix: un helper `formatPercent(bps, locale)` cacheado en `lib/money`.
13. **Baja. Listas renderizadas con `.map` en lugar de FlatList.** `QuickListScreen.tsx:68-72` (sin límite) y los pagos en `SettleScreen.tsx:95` (hasta 50). Hoy no se nota; conviene pasar a FlatList si crecen.
14. **Información:**
    - Ya usáis TanStack Query (con persistencia, invalidación selectiva y refresco al volver a una pantalla), así que no hace falta añadir nada.
    - React Compiler está activo, lo que cubre la memoización.
    - Las listas de gastos usan SectionList o FlatList con `keyExtractor`.
    - Las queries de la home de grupo van en paralelo.
    - Hay una pequeña cascada en `NewExpenseScreen.tsx:88-89`: categorías y presets solo se piden cuando ya cargó el grupo. Normalmente ya están en caché.

### Buenas prácticas / arquitectura
15. **Baja. Casts sin comprobar en callbacks de UI.** `InsightsScreen.tsx:90,103`, `SplitRuleScreen.tsx:96`, `SplitTable.tsx:88` y `SettingsScreen.tsx:77,91` usan `v as X`. `SettleScreen.tsx:43` ya usa un type guard; conviene seguir ese patrón en todas.
16. **Baja. Parámetro de ruta sin validar.** `route.ts:7-10`: `groupId` no se valida (puede ser `string[]` o no ser un UUID). La API lo rechaza, así que es solo robustez. Tampoco hay ruta `+not-found`: un deep link inválido muestra la pantalla por defecto de Expo Router, sin traducir.
17. **Baja. Texto corrupto en un comentario.** `features/groups/api.ts:57` dice `keyword â†’ category` en lugar de `keyword → category`.
18. **Baja. Diferencias con el spec y el monorepo:**
    - `docs/13:120` pide hápticos con `expo-haptics`; la dependencia está instalada y no se usa.
    - La app usa TypeScript `~6.0.3`, mientras `domain` y `api-client` usan `^5.6.0`.
19. **Bien:**
    - Las rutas de `app/` son finas y la lógica vive en `src/features`.
    - `strict` y `noUncheckedIndexedAccess` están activos y no hay `any`.
    - La paridad es/en la garantiza el tipo (`en: typeof es`).
    - Los botones tienen áreas táctiles de 48dp o más.
    - Los colores salen de tokens, salvo los de la marca en `BootMark.tsx:31,221`.

### Duplicación / código muerto
20. **Baja. Componente muerto.** `components/BackendPlaceholder.tsx` no se usa en ningún sitio, y tampoco sus claves `backend.*` de `es.ts:45` y `en.ts`.
21. **Baja. Checkbox duplicado.** `CheckboxBox` en `SettleScreen.tsx:426-436` repite la parte visual de `components/Checkbox.tsx`.
22. **Baja. El formateo de porcentajes está repetido en 5 sitios** (ver punto 12).
23. **Baja. Patrón repetido en `api.ts`.** `groupId ?? ''` junto con `enabled: !!groupId` aparece unas 10 veces. Un helper `groupQuery(key, fn)` lo simplificaría.
24. No quedan restos de la funcionalidad de valores recurrentes.

### Tests
25. **Media. Lógica crítica dentro de componentes y sin tests:**
    - el cálculo del diff al editar (`NewExpenseScreen.tsx:217-233`, ligado al punto 5);
    - la reutilización de ids de pago en el settle (`SettleScreen.tsx:169-199`).

    Fix: sacarlas a funciones puras (`expenseChanges`, `paymentIdFor`) y testearlas.

    ✅ **Hecho (2026-11-30).** `expense-changes.ts` (`expenseChanges(original, form)`, recibe solo los campos que compara) y `payment-ids.ts` (clase `PaymentIds` con `idFor` y `recorded`, el generador de ids se inyecta en lugar de un `paymentIdFor` suelto, porque hace falta olvidar el id al registrar el pago). `NewExpenseScreen` y `SettleScreen` las usan sin cambiar el comportamiento. Tests: 9 de `expenseChanges` (incluido el caso del punto 5: el diff contra la versión abierta no revierte cambios ajenos) y 4 de `PaymentIds` (reintento, otro importe o par, después de registrar, ids pendientes que se conservan).
26. **Baja. Otros huecos:**
    - El `migrate` del persist (`stores/quick-splits.ts:93-104`, `stores/preferences.ts:29-32`) no se prueba como cadena; solo se testean las funciones del modelo.
    - Faltan tests de la limpieza al cerrar sesión (`AuthListener.tsx:38-44`) y de `signOut` con error.
    - No hay ningún test de componentes: vitest corre en entorno `node`.

### Estilo del usuario
27. **Cumple.**
    - No se usa `React.*` ni `import * as React`; se usan imports con nombre y `type`.
    - Comillas simples en todo el código.
    - Comentarios y logs en inglés.
    - No hay textos de UI fuera de i18n. Las únicas excepciones son `accessibilityLabel='Splitranch'` en `Logo.tsx:22` y `BootMark.tsx:171`, que es el nombre de marca y es aceptable.

## Lo que está bien hecho
- La sesión va en MMKV cifrado con AES-256 y la clave en SecureStore (Keystore). El caché de queries va cifrado y separado de la sesión, y se borra al cerrar sesión.
- La renovación del token está ligada al AppState, como recomienda Supabase.
- El login con Google usa nonce obligatorio, falla de forma segura, carga el módulo nativo en diferido y no admite dos intentos a la vez.
- El dinero está bien resuelto: el reparto de céntimos se hace con BigInt, `parseMoney` no acepta valores ambiguos, los formatters están cacheados y la lógica del dominio está compartida con paridad (Quick splits la reutiliza entera).
- Las escrituras de Quick splits se agrupan en una sola (debounce) y se vuelcan a disco cuando la app pasa a segundo plano.
- La validación de URLs de notificaciones y la pantalla de arranque durante el cold start de Render están bien pensadas y tienen tests.

## Plan de acción priorizado
| Fase | Ítem | Esfuerzo |
|---|---|---|
| Inmediato | ✅ 5. Diff y `If-Match` contra la versión original del gasto, más diálogo de conflicto | M |
| Inmediato | ✅ 7. Cerrar sesión sin red (comprobar `error`, respaldo `local`, `busy` y timeout) | S |
| Inmediato | ✅ 6a. `onlineManager` con NetInfo o expo-network, y `ErrorScreen` solo sin datos | S |
| Inmediato | ✅ 1. `blockedPermissions` en `app.config.ts` | S |
| Inmediato | ✅ API-1. Borrar grupos guardados con espacios en el nombre (comparar contra `group.name.trim()`; backend C3) | S |
| Corto plazo | 6b. Cola de gastos sin conexión según `docs/05` (mutations persistidas, aviso, editar/borrar deshabilitados) | L |
| Corto plazo | ✅ 8. Navegación desde notificación con la app cerrada, esperando al navegador | S |
| Corto plazo | ✅ 25. Extraer `expenseChanges` y `paymentIdFor` y testearlas | M |
| Corto plazo | 2, 9, 10. `removeQueries` al salir de un grupo, reintento completo en settle, importe no editable en solo lectura | S |
| Corto plazo | QA-1. Gasto guardado sin respuesta: tratar `id_conflict` abriendo el gasto ya guardado | S |
| Corto plazo | QA-2. "Edited by" en todo gasto nuevo: usar `version > 1` (y alinear `updated_at` en el backend) | S |
| Mejora continua | 12, 22. Helper `formatPercent` cacheado | S |
| Mejora continua | 20, 21, 23, 17, 18. Borrar `BackendPlaceholder` y sus claves, reutilizar `Checkbox`, helper de queries, arreglar el texto corrupto, decidir sobre `expo-haptics`, unificar la versión de TypeScript | S |
| Mejora continua | 3, 15, 16. Clave de cifrado robusta, type guards en lugar de casts, `+not-found` y validar `groupId` | S |
| Mejora continua | 26. Tests de los `migrate` del persist y de la limpieza al cerrar sesión; valorar tests de componentes | M |
| Mejora continua | API-2, API-3, API-4. Mensajes para la carrera de C1, los pagos en disputa de C4 y el 503 de S1 | S |
| Mejora continua | QA-3. Pagos sin confirmar visibles en la tarjeta de saldo plegada | S |

## Pendientes por los cambios del backend

Ajustes del front que surgen de los cuatro puntos del plan inmediato de [la revisión del backend](2026-11-27-backend-review.md): C1 (`aaece66`), C2/C3 (`c5e9e68`), C4 (`1af9c4b`) y S1 (`2873fc1`). Llevan el prefijo `API-` para no confundirlos con los hallazgos numerados de arriba.

- [x] **API-1. Necesario (C3). Habilitar el borrado de grupos guardados con espacios en el nombre.** (`src/features/groups/GroupSettingsScreen.tsx:208`)
  - **Problema:** el botón se habilita con `confirmName.trim() !== group.name`. Si el grupo se guardó antes como `"Piso "`, el nombre recortado nunca coincide y el botón queda deshabilitado para siempre. El backend ya acepta ese borrado porque compara contra `group.name.strip()`.
  - **Fix:** comparar contra `group.name.trim()`, tanto en `disabled` como en la llamada a `deleteGroup.mutate`.
  - ✅ **Hecho (2026-11-30).** `disabled` compara `confirmName.trim()` con `group.name.trim()`. La llamada a `deleteGroup.mutate` ya enviaba `confirmName.trim()`, que es lo que el backend compara contra `group.name.strip()` (`use_cases/groups.py:242`), así que no necesitó cambios.
- [ ] **API-2. Opcional (C1). Mensaje claro cuando un miembro sale mientras se guarda un gasto o un pago.** (`src/features/groups/NewExpenseScreen.tsx:180`, `src/features/groups/SettleScreen.tsx:197`)
  - **Problema:** con la carrera resuelta, quien guarda un gasto pagado por un miembro que acaba de salir recibe `422 invalid_payer`, y un pago con ese miembro recibe `422 invalid_payment`. Hoy eso cae en el toast genérico y la pantalla sigue mostrando al miembro que se fue.
  - **Fix:** con esos códigos, mostrar un texto propio (por ejemplo "Ese miembro ya no está en el grupo") e invalidar `queryKeys.group(groupId)` para recargar los miembros.
- [ ] **API-3. Opcional (C4). Que el aviso de saldar mencione los pagos en disputa.** (`src/i18n/es.ts:96`, `src/i18n/en.ts:98`, clave `group.settleFirst`)
  - **Problema:** borrar el grupo ahora también se bloquea con pagos `disputed`. El texto actual ("sin pagos pendientes") vale, pero puede no quedar claro que un pago en disputa cuenta como pendiente.
  - **Fix:** algo como "el balance debe ser cero, sin pagos pendientes ni en disputa", en los dos idiomas.
- [ ] **API-4. Opcional (S1). Mensaje propio para `503 auth_unavailable`.** (`src/features/groups/*`, handlers `onError` de las mutations)
  - **Contexto:** el cliente ya se comporta bien: `authFetch` (`src/lib/api/client.ts`) solo refresca la sesión ante 401, así que con 503 no hay bucle, y las queries reintentan los 5xx dos veces (`src/lib/query/client.ts`).
  - **Fix:** que las mutations que fallen con `auth_unavailable` muestren "El servicio no está disponible, probá en un rato" en lugar del error genérico. Se puede hacer en un helper común con `apiErrorCode`.

C2 no necesita cambios: el front ya recorta el texto y deshabilita el envío con texto vacío en todos los formularios afectados.

### Plan de corto plazo del backend

Revisado: P1 (`cfa504c`), C5 (`2556cf7`), S3/S4 (`5f49e55`), código muerto y B1 (`2e72b29`, `35aa245`) y B3. Ninguno necesita cambios en la app:

- **P1:** el formato de la lista de gastos no cambia; solo responde con menos consultas.
- **C5:** `NewCategoryScreen` y `CategoryPresetsScreen` ya muestran `categories.exists` y `presets.exists` para `category_exists` y `preset_exists`; la carrera que antes daba 500 cae ahora en ese mismo mensaje. `NewExpenseScreen` (un `newId` por pantalla) y `SettleScreen` (`paymentIds` por sugerencia) reusan el id al reintentar, así que el 200 que ahora recibe un reintento simultáneo se trata como éxito sin tocar nada.
- **S3:** la app no manda `X-Request-ID`. Mandarlo sería una mejora de soporte (cruzar un error de la app con los logs), no de experiencia.
- **S4:** solo hay inicio de sesión con Google; los tokens anónimos no existen en la app.
- **Código muerto, B1 y B3:** el formato del cursor, `can_edit` y las respuestas no cambian.

### Mejora continua del backend (2026-11-28)

Revisado: P2, P4/B6 (migración 0013), B7, P3, B4 y S5 (S2 y C6 no se hicieron). Ninguno necesita cambios en la app:

- **P2:** `/balance` devuelve los mismos campos y los mismos valores; solo se calcula con sumas en SQL. Las tarjetas de saldo y Settle up no cambian.
- **P4/B6 y B7:** son un índice, una configuración de las funciones de la base y documentación; la API responde igual.
- **P3:** el 412 sigue trayendo el código `version_conflict` y el recurso actual. `NewExpenseScreen` y `SettleScreen` reaccionan al código, que no cambió. `member_left` también sigue igual.
- **B4:** `/config` ahora informa `features.push` con el valor real, pero la app no llama a `/config`. Usarlo para ocultar los avisos de notificaciones cuando el servidor no envía push no aporta hoy: en producción el push siempre está activo.
- **S5:** la app no pide `/v1/openapi.json` en tiempo de ejecución; los tipos de `@split-ranch/api-client` se generan del código, no de la URL.

## Encontrado en QA con el emulador (2026-11-28)

Probado en el emulador Android con el grupo Test, contra la API local conectada a la base cloud. Llevan el prefijo `QA-`.

- [ ] **QA-1. Bug. Un gasto que se guardó sin respuesta no se puede volver a guardar si se cambia algo.** (`src/features/groups/NewExpenseScreen.tsx:94` y `:180`)
  - **Reproducción:** se carga "Reintento QA" por 10 € y se toca Save. La conexión se corta mientras el servidor procesa (lock en la fila del grupo y `adb kill-server`). El servidor guarda el gasto, pero la app no recibe respuesta y se queda en el formulario. Si se cambia el monto a 12 € y se guarda de nuevo, aparece "Could not save the expense." y no se crea nada. Volviendo a 10 €, se guarda al instante (200) y la pantalla se cierra.
  - **Causa:** `newId` es fijo para todo el formulario (`useState`). Un segundo envío con el mismo id y otro payload recibe `409 id_conflict`, que cae en el toast genérico de `onError`.
  - **Impacto:** mientras no repita el payload original, el usuario no puede guardar desde esa pantalla, y no entiende por qué. El primer gasto ya está en el balance sin que lo sepa; si sale y lo vuelve a cargar, queda duplicado.
  - **Fix:** con `id_conflict`, pedir `GET /expenses/{newId}`. Si existe en el grupo, avisar "Este gasto ya se había guardado", invalidar la lista y abrir el gasto en modo edición para aplicar los cambios ahí, con `PATCH` e `If-Match`. Agregar el texto en `es.ts` y `en.ts`.
- [ ] **QA-2. Bug. Todo gasto nuevo aparece como "edited by".** (`src/features/groups/NewExpenseScreen.tsx:260`; backend `use_cases/expenses.py`, `create_expense`)
  - **Reproducción:** el detalle de un gasto recién creado muestra "Added by You · edited by You".
  - **Causa:** desde `fc34916` ("expenses order by time", 26/11), `create_expense` pone `created_at = clock.now()` desde Python, mientras que `updated_at` lo pone la base con `now()` (la hora de inicio de la transacción). Nunca coinciden. La app muestra "edited by" cuando `updated_at !== created_at`, y el gasto nace con `updated_by_user_id`. En la base, de 23 gastos con `version = 1`, los 13 anteriores al 26/11 tienen las fechas iguales y los 10 posteriores, distintas (hasta 0,15 s).
  - **Fix:** en la app, mostrar "edited by" solo con `expense.version > 1`. Así también se corrigen los gastos que ya existen. En el backend, por coherencia, poner `updated_at` con el mismo valor que `created_at` al crear.
- [ ] **QA-3. Mejora. La tarjeta de saldo plegada parece contradecir a "Settle up" cuando hay pagos sin confirmar.** (`src/features/groups/GroupHomeScreen.tsx:190` y el texto bajo el importe)
  - **Caso real (grupo Test):** la home dice "You owe €41.50". Settle up muestra "Franco Amoroso → You €10.00", porque hay 51,50 € enviados (`sent`) sin confirmar: 30,00 € del 25/11 y 21,50 € del 27/11. Es el comportamiento previsto: el saldo cuenta solo los pagos confirmados y las sugerencias descuentan los enviados. Pero "€51.50 waiting for confirmation" y la sugerencia solo se ven al desplegar la tarjeta. Que los dos miembros tengan el mismo nombre lo hace todavía más confuso.
  - **Fix:** con `pending > 0`, mostrar el pendiente también en la vista plegada, por ejemplo "You owe €41.50 · €51.50 waiting for confirmation", o explicar el resultado una vez confirmados los pagos. Valorar distinguir a los miembros con nombre repetido.
