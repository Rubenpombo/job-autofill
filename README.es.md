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

<p align="center">
  <a href="README.md">English</a> | <strong>Espanol</strong>
</p>

Extension Manifest V3 para Chrome y Brave que rellena formularios de empleo en espanol e ingles de forma local y determinista. No usa IA externa ni envia datos fuera del navegador; tu perfil y tu CV se guardan unicamente en `chrome.storage.local`.

## Por que usarla

<p align="center">
  <img src="docs/use-case.png" alt="Antes y despues de usar Job Autofill Local sobre el mismo formulario: el parser del ATS mete el primer apellido en Middle Name, duplica el prefijo en el telefono de 9 digitos y deja vacios historial laboral, visado, idiomas y expectativa salarial; al pulsar Alt+Shift+F la extension repara y rellena en verde en local y marca en ambar lo obligatorio pendiente" width="860">
</p>

Subes tu PDF a Workday o Greenhouse esperando que rellene el formulario por ti. Cinco segundos despues, ya estas corrigiendo tu propio nombre. Tu segundo apellido ha desaparecido o ha caido en Middle Name, el telefono ha perdido el prefijo o se ha cortado en nueve digitos, LinkedIn se ha quedado sin `https://` y el historial laboral ha vuelto en blanco.

Luego bajas por la pagina y aparece todo lo que un CV nunca responde. Todavia tienes que contestar permiso de trabajo, patrocinio de visado, preaviso, si trabajaste antes en la empresa, preguntas EEO, cinco desplegables para un solo idioma y selectores React que el autocompletado del navegador deja vacios. Diez candidaturas despues, has pasado la tarde corrigiendo errores de un parser y marcando las mismas respuestas.

`Job Autofill Local` resuelve todo el formulario dentro de tu navegador, sin IA externa ni servidores en la nube:

1. Guardas tu perfil y tu CV estandar una sola vez en `chrome.storage.local`.
2. Abres la oferta y pulsas `Alt+Shift+F` (o haces clic en **"Rellenar formulario"** en el popup).
3. La extension adjunta tu CV, espera a que el parser del ATS termine de rellenar campos, corrige los datos basicos mal extraidos sin pisar descripciones de experiencia y completa screening, EEO, idiomas y bloques repetibles.
4. Los campos completados quedan en **verde**; los obligatorios por revisar quedan en **ambar**. Revisas lo importante y pulsas **Enviar** tu mismo.

## Que hace

- Detecta campos en ingles y espanol por `label`, `aria-label`, `placeholder`, `name`, `id`, `autocomplete` y `data-automation-id` (Workday, Greenhouse, Lever, Ashby y similares), incluyendo iframes y shadow DOM.
- Adapta nombre y apellidos al formato del formulario (`Full Name`, `First Name + Last Name`, o `Nombre + Primer apellido + Segundo apellido`, dejando `Middle Name` vacio si no tienes).
- Formatea el telefono segun tenga selector de prefijo al lado, `maxlength` o `pattern`, con selector manual de formato en el popup.
- Rellena desplegables nativos, selectores ARIA personalizados, radios, checkboxes, bloques de idiomas, bloques repetibles de historial laboral/academico y preguntas habituales de screening o EEO.
- Permite definir reglas propias (`palabra1|palabra2 -> respuesta`) y exportar o importar tu perfil en JSON.
- **CV estandar integrado con analisis local 100% en el navegador**: sube tu CV una sola vez (PDF, DOCX o TXT) en las opciones de la extension. Se guarda en `chrome.storage.local` para adjuntarlo automaticamente en cada oferta y rellena los campos seguros de tu perfil (nombre, email, telefono, enlaces, ubicacion, idiomas, educacion y experiencia) sin tocar preguntas sensibles.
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
