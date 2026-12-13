<p align="center">
  <img src="docs/logo.png" alt="Job Autofill Local logo" width="128" height="128">
</p>

<h1 align="center">Job Autofill Local (ES/EN)</h1>

<p align="center">
  Rellena formularios de empleo en un clic, 100% en local y sin IA externa.<br>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-2563eb">
  <img alt="Chrome | Brave" src="https://img.shields.io/badge/Chrome%20%7C%20Brave-supported-16a34a">
  <img alt="ES | EN" src="https://img.shields.io/badge/idiomas-ES%20%7C%20EN-334155">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-0f172a"></a>
</p>

Extension Manifest V3 para Chrome y Brave que rellena formularios de empleo en espanol e ingles de forma local y determinista. No usa IA externa ni envia datos fuera del navegador; tu perfil se guarda unicamente en `chrome.storage.local`.

## Por que usarla

<p align="center">
  <img src="docs/use-case.png" alt="Caso de uso tipico: en lugar de escribir los mismos datos en cada portal de empleo, pulsas Alt+Shift+F y la extension rellena el formulario en local, marcando en verde lo completado y en ambar lo que debes revisar antes de enviar" width="860">
</p>

Cada portal de empleo (Workday, Greenhouse, Lever, Ashby...) pide los mismos datos con formatos distintos: nombre, email, telefono, CV, idiomas, experiencia y preguntas de screening. En vez de reescribirlos en cada candidatura:

1. Guardas tu perfil y tu CV una sola vez, solo en tu navegador.
2. En la oferta, pulsas `Alt+Shift+F` (o **"Rellenar formulario"** en el popup).
3. La extension adjunta el CV y rellena los campos: en **verde** lo completado y en **ambar** los obligatorios que tienes que revisar.
4. Revisas y pulsas **Enviar** tu mismo; la extension nunca envia la candidatura.

## Que hace

- Detecta campos en ingles y espanol por `label`, `aria-label`, `placeholder`, `name`, `id`, `autocomplete` y `data-automation-id` (Workday, Greenhouse, Lever, Ashby y similares), incluyendo iframes y shadow DOM.
- Adapta nombre y apellidos al formato del formulario (`Full Name`, `First Name + Last Name`, o `Nombre + Primer apellido + Segundo apellido`, dejando `Middle Name` vacio si no tienes).
- Formatea el telefono segun tenga selector de prefijo al lado, `maxlength` o `pattern`, con selector manual de formato en el popup.
- Rellena desplegables nativos, selectores ARIA personalizados, radios, checkboxes, bloques de idiomas, bloques repetibles de historial laboral/academico y preguntas habituales de screening o EEO.
- Permite definir reglas propias (`palabra1|palabra2 -> respuesta`) y exportar o importar tu perfil en JSON.
- **CV estandar integrado con analisis ATS 100% local**: sube tu CV una sola vez (PDF, DOCX o TXT) en las opciones de la extension. Se guarda en `chrome.storage.local` para adjuntarlo automaticamente en cada oferta y rellena los campos seguros de tu perfil (nombre, email, telefono, enlaces, ubicacion, idiomas, educacion y experiencia) sin tocar preguntas sensibles.
- Incluye modo de correccion post-ATS para arreglar campos clave mal parseados tras subir el CV (dos apellidos, telefono, URLs, ubicacion) sin sobrescribir experiencia ni respuestas abiertas.
- Opcionalmente (seccion Avanzado), soporta un **Local Bridge** (`127.0.0.1` / `localhost`, desactivado por defecto) para flujos avanzados con multiples CVs locales por empresa/rol o snippets de respuestas.
- Ignora campos de contrasena, CAPTCHAs y casillas de newsletter/marketing. Nunca pulsa el boton de envio y marca en verde lo rellenado y en ambar los campos obligatorios que falten.

## Instalacion y uso

1. Descarga o clona este repositorio.
2. Abre `chrome://extensions` o `brave://extensions` y activa el Modo de desarrollador.
3. Pulsa "Cargar descomprimida" y selecciona la carpeta del proyecto.
4. Haz clic en el icono de la extension, abre **"Configurar perfil"** y sube tu **CV estandar (PDF, DOCX o TXT)** en la tarjeta superior. La extension lo guardara localmente y rellenara automaticamente los campos seguros de tu perfil.
5. Revisa los datos extraidos, completa las preguntas restantes (autorizacion de trabajo, visado, preferencias, etc.) y pulsa **"Guardar perfil"**.
6. En cualquier oferta de empleo, pulsa `Alt+Shift+F` (o abre el popup y haz clic en **"Rellenar formulario"**). La extension adjuntara automaticamente tu CV guardado, esperara al parser del ATS del portal, corregira los campos mal parseados y completara el resto.

Si prefieres adjuntar otro CV manualmente en una candidatura concreta, selecciona "No subir CV en esta ejecucion" en el popup (o sube tu archivo primero y luego lanza `Alt+Shift+F`). Si el portal autocompleto mal algun dato, marca "Sobrescribir campos ya rellenos" en el popup y vuelve a ejecutarlo.

## Tests

```bash
node --test tests/engine.test.js
```

Tambien puedes abrir `tests/playground.html` en el navegador para probar distintos controles en local (para archivos `file://`, activa "Permitir acceso a URL de archivo" en los detalles de la extension).

## Licencia

[MIT](LICENSE)

---

**Aviso:** esta extension solo ayuda a rellenar formularios con los datos que has guardado en tu perfil local, pero un humano debe revisar siempre todos los campos antes de enviar cualquier candidatura. Presta especial atencion y verifica manualmente las preguntas sobre visado, patrocinio y legalidad para trabajar en el pais de la oferta.
