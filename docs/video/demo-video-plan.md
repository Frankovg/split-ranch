# Plan del vídeo demo de Splitranch

Guion y procedimiento para grabar el vídeo demo en el emulador `Pixel_10_Pro` (Android 17, 1280x2856, 480 dpi), manejándolo por `adb` para que parezca un móvil real: toques sobre la pantalla, escritura tecla a tecla sobre Gboard y pausas para que se entienda cada pantalla.

Toda la app y todo lo que se escribe va en **inglés**.

## 1. Preparación (antes de grabar)

### Entorno
- `pnpm api:dev` y `pnpm mobile:dev` en marcha; `adb reverse` de 8081 y 8000 aplicado.
- App `com.splitranch.app` abierta con sesión iniciada, idioma de la app en inglés, en la pestaña **Ranchs** (Home).
- La app usa la API local (`localhost:8000`). Todo lo que se haga en el vídeo (gasto, edición, pago, gasto de la IA) se guarda de verdad en la base de datos que use esa API.

### Datos que tienen que existir (comprobar antes con capturas)
- Grupo **Home Expenses** con 2 miembros, uno de ellos **Franco Amoroso**.
- Al menos un gasto **Dinner** pagado por alguien que *no* sea Franco Amoroso (si no, el paso 4 no cambia nada).
- Balance distinto de cero, para que en **Settle up** haya algo que pagar o recibir.
- Gastos de **Transport** míos en **noviembre de 2026**, para que el filtro del paso 6 muestre datos.
- Gastos de supermercado en noviembre y en diciembre de 2026, para el gráfico del paso 8.
- Ningún quick split llamado "Dinner with friends" (o borrarlo antes).

### Emulador con aspecto de móvil real
- Barra de estado limpia con el modo demo del sistema (hora 10:00, batería y señal llenas, sin iconos de notificación):
  ```sh
  adb shell settings put global sysui_demo_allowed 1
  adb shell am broadcast -a com.android.systemui.demo -e command enter
  adb shell am broadcast -a com.android.systemui.demo -e command clock -e hhmm 1000
  adb shell am broadcast -a com.android.systemui.demo -e command battery -e level 100 -e plugged false
  adb shell am broadcast -a com.android.systemui.demo -e command network -e wifi show -e level 4 -e mobile show -e datatype none -e level 4
  adb shell am broadcast -a com.android.systemui.demo -e command notifications -e visible false
  ```
  Al acabar: `adb shell am broadcast -a com.android.systemui.demo -e command exit`.
- Ocultar el botón flotante de herramientas de desarrollo (el engranaje gris abajo a la derecha de la Home), desde el menú de desarrollo del dev client. Si no se puede ocultar, avisar antes de grabar.
- Sin círculos de toques (`show_touches` = 0) y sin "puntero" (`pointer_location` = 0).
- No molestar activado (`adb shell cmd notification set_dnd priority`) para que no salten notificaciones.
- Teclado: Gboard en inglés, siempre visible (`show_ime_with_hard_keyboard = 1`, `hw.keyboard=no`). Ya está configurado.

## 2. Cómo se maneja el emulador

- **Encontrar elementos:** `adb shell uiautomator dump` y buscar por `text` o `content-desc` (las etiquetas de accesibilidad de la app: `Insights`, `More options`, `Search`…). Tocar el centro de sus `bounds`. Si algo no aparece en el dump, captura de pantalla con `adb exec-out screencap -p` y coordenadas de la imagen (la imagen va a resolución real, 1280x2856).
- **Tocar:** `adb shell input tap X Y`, con una pequeña variación de ±5 px para que no parezca robótico.
- **Escribir:** las teclas de Gboard no aparecen en el árbol de accesibilidad, así que primero se hace una captura con el teclado abierto, se apuntan las coordenadas de cada tecla (layout de letras, de símbolos y el teclado numérico `decimal-pad` de los importes) y luego se toca tecla a tecla con 120–250 ms aleatorios entre pulsaciones. Así se ve cada tecla iluminarse como si se escribiera con el dedo. Nada de `input text`, que pega el texto de golpe.
  - Mayúsculas: con la tecla shift de Gboard (la mayúscula automática al empezar ya la pone Gboard).
  - Importes: con coma (`34,67`), la app la acepta.
  - Revisar con una captura después de cada campo: si Gboard ha autocorregido algo, borrar y repetir antes de seguir.
- **Cerrar el teclado:** tocar el botón de ocultar teclado de Gboard (la flecha hacia abajo de la barra de navegación). No `keyevent BACK`, que puede salir de la pantalla.
- **Hacer scroll:** `adb shell input swipe X Y1 X Y2 DUR` con duraciones largas (700–1200 ms) para que se vea como un dedo. Para "bajar lentamente" (paso 7), varios swipes cortos con pausas de 1,5 s.
- **Volver atrás:** tocar la flecha atrás de la cabecera de la app; si no la hay, gesto desde el borde izquierdo (`input swipe 5 1400 500 1400 300`).
- **Pausas:** 1–2 s quieto en cada pantalla nueva antes de tocar nada, y 0,5–1 s antes de cada toque importante, para que en el vídeo se vea a dónde se va.
- **Esperas de red / IA:** no avanzar por tiempo fijo; comprobar con `uiautomator dump` que ha aparecido lo esperado (la tarjeta, el gráfico, el gasto) y luego esperar 1–2 s más.
- Antes de la toma buena, hacer un **ensayo sin grabar** de cada paso para sacar las coordenadas y los tiempos, y dejar los datos como estaban, o recrearlos, si el ensayo los cambia.

## 3. Grabación

- Una sola toma continua en el dispositivo:
  ```sh
  adb shell screenrecord --time-limit 0 --bit-rate 20000000 /sdcard/splitranch-demo.mp4
  ```
  en segundo plano. Si el codificador no acepta 1280x2856, usar `--size 1080x2410` (misma proporción).
- Parar con `adb shell pkill -INT screenrecord` (para que el MP4 se cierre bien), esperar 2 s y bajarlo con `adb pull /sdcard/splitranch-demo.mp4 docs/video/` (o a la carpeta que se decida; no se sube al repo).
- Si un paso sale mal durante la toma, parar, restaurar el estado y regrabar desde el principio de ese paso en un archivo aparte (`splitranch-demo-paso-N.mp4`) para unirlo en la edición.

## 4. Guion paso a paso

### Paso 1 – Home → grupo
1. Arranca la grabación con la app en **Ranchs** (Home). Quieto **2 s**.
2. Tocar la tarjeta **Home Expenses**. Esperar a que cargue el grupo.

### Paso 2 – Nuevo gasto
1. Quieto **2 s** en el grupo.
2. Tocar el botón **+** (Add expense).

### Paso 3 – Gasto de supermercado
1. Campo **Amount**: escribir `34,67` en el teclado numérico.
2. Campo **Description**: escribir `Supermarket`.
3. Cerrar Gboard para que se vea el formulario entero (comprobar que se ha elegido la categoría que toque).
4. Quieto **1,5 s** y tocar **Save**.
5. De vuelta en el grupo, quieto 1,5 s con el gasto nuevo a la vista.

### Paso 4 – Editar un Dinner y ver el historial
1. Tocar el primer gasto **Dinner** de la lista de **Expenses**. Se abre su pantalla de edición. Quieto 1,5 s.
2. Bajar con scroll hasta **Change history** y desplegarlo. Quieto 1,5 s para que se vean las entradas.
3. Subir de nuevo, abrir **Who paid** y elegir **Franco Amoroso**. Quieto 1 s.
4. Tocar **Save**.
5. Volver a abrir ese mismo Dinner, bajar al historial desplegado y quedarse 2 s para que se vea la nueva entrada del cambio de pagador. Después volver al grupo.

### Paso 5 – Settle up
1. En el grupo, tocar la tarjeta **Settle up** y luego el botón **Settle up**.
2. En **How it was paid**, elegir **Bank transfer**.
3. En **Details (optional)**, escribir `December, first half`.
4. Cerrar Gboard, quieto 1 s y tocar el botón que corresponda: **I have paid {importe}** o **I have received {importe}**.
5. Quieto 1,5 s viendo el pago registrado.

### Paso 6 – Insights
1. Volver al grupo. Quieto 1,5 s.
2. Tocar el icono **Insights** de la cabecera. Quieto 1,5 s.
3. Elegir **Just me**. Con el periodo en **Month**, tocar **Previous month** hasta que ponga **November 2026**. Quieto 1,5 s.
4. En **By category**, tocar **Transport** para ver solo ese dato. Quieto 2 s.

### Paso 7 – Ajustes del grupo
1. Volver al grupo. Quieto 1,5 s.
2. Abrir el menú **⋮** (More options) y tocar **Group settings**.
3. Bajar despacio hasta el final: swipes cortos con 1,5–2 s de pausa entre cada uno, para que en la edición se puedan explicar las opciones.

### Paso 8 – Chat con la IA: gráfico
1. Volver al grupo. Quieto 1,5 s.
2. Abrir **Assistant**.
3. Escribir: `Show me a chart comparing last month's supermarket spending with this month's` y enviar.
4. Esperar a que aparezca el gráfico. Quieto 2 s.
5. Tocar **Share chart**; cuando salga la hoja de compartir de Android, quieto 1,5 s y cerrarla sin compartir.

### Paso 9 – Chat con la IA: añadir un gasto
1. Tocar **New chat** y en el modal confirmar con **Clear and start over**.
2. Escribir: `Add a new expense for kids' gifts of 27,35€, paid by me` y enviar.
3. Esperar a la tarjeta **New expense**. Quieto 2 s y tocar **Confirm**. Esperar a **Saved**.
4. Volver al grupo y quedarse 2 s con el gasto nuevo de la IA visible arriba de la lista.

### Paso 10 – Quick splits: repartir un total
1. Volver a la Home (Ranchs). Quieto 1,5 s.
2. Pestaña **Quick splits** → **New split**.
3. **Name**: `Dinner with friends`.
4. Participantes con **Add participant**: `Manu`, `Julia`, `Me`.
5. Modo **Split a total**. En **How much each one paid**: Julia `34,43`, Me `5,00`.
6. Cerrar Gboard y bajar hasta **Result**. Quieto 2 s.
7. Tocar **Share result**; con la hoja de compartir abierta (se ve el texto), quieto 2 s y cerrarla sin compartir.

### Paso 11 – Quick splits: gastos detallados
1. Subir y elegir el modo **Itemised expenses**.
2. **Add expense**: Description `Dinner`, Amount `34,43`, Paid by **Julia**, Split between todos. Guardar.
3. **Add expense**: Description `Parking`, Amount `5`, Paid by **Me**, Split between todos. Guardar.
4. Bajar hasta el resultado. Quieto 2 s.
5. En **Payments**, tocar **Pay** en las dos personas que deben dinero para marcarlas como pagadas. Quieto 1,5 s.
6. Volver a la Home de la app, quieto 2 s y parar la grabación.

## 5. Al terminar
- Parar y bajar el MP4; comprobar que dura lo esperado y se ve entero.
- Salir del modo demo de la barra de estado y desactivar No molestar.
- Decidir si se borran los datos creados en la grabación (gasto Supermarket, pago, gasto de la IA, quick split).

## 6. Dudas a confirmar antes de grabar
1. Paso 4: después de guardar el cambio de pagador, ¿vuelvo a abrir el Dinner para que se vea la nueva entrada en el historial (como está en el plan)?
2. Paso 5: "December first quarter" sería "primer trimestre"; propongo `December, first half` (primera quincena). ¿Te vale?
3. Paso 10: "Juli" es la participante **Julia**, ¿verdad?
4. Paso 11: ¿el gasto se llama `Dinner` en inglés, como el resto?
