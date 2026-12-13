# Job Autofill Local (ES/EN)

Extension Manifest V3 para Chrome y Brave que rellena formularios de empleo en espanol e ingles de forma local y determinista. No usa IA externa ni envia datos fuera del navegador; tu perfil se guarda unicamente en `chrome.storage.local`.

## Que hace

- Detecta campos en ingles y espanol por `label`, `aria-label`, `placeholder`, `name`, `id`, `autocomplete` y `data-automation-id` (Workday, Greenhouse, Lever, Ashby y similares), incluyendo iframes y shadow DOM.
- Adapta nombre y apellidos al formato del formulario (`Full Name`, `First Name + Last Name`, o `Nombre + Primer apellido + Segundo apellido`, dejando `Middle Name` vacio si no tienes).
- Formatea el telefono segun tenga selector de prefijo al lado, `maxlength` o `pattern`, con selector manual de formato en el popup.
- Rellena desplegables nativos, selectores ARIA personalizados, radios, checkboxes, bloques de idiomas, bloques repetibles de historial laboral/academico y preguntas habituales de screening o EEO.
- Permite definir reglas propias (`palabra1|palabra2 -> respuesta`) y exportar o importar tu perfil en JSON.
- Incluye modo de correccion post-ATS para arreglar campos clave mal parseados tras subir el CV (dos apellidos, telefono, URLs, ubicacion) sin sobrescribir experiencia ni respuestas abiertas.
- Soporta un **Local Bridge opcional** (solo `127.0.0.1` / `localhost`, desactivado por defecto) para detectar y subir automaticamente tu CV local, esperar al parser interno del ATS, cargar snippets de respuestas y emitir eventos locales.
- Ignora campos de contrasena, CAPTCHAs y casillas de newsletter/marketing. Nunca pulsa el boton de envio y marca en verde lo rellenado y en ambar los campos obligatorios que falten.

## Instalacion y uso

1. Descarga o clona este repositorio.
2. Abre `chrome://extensions` o `brave://extensions` y activa el Modo de desarrollador.
3. Pulsa "Cargar descomprimida" y selecciona la carpeta del proyecto.
4. Haz clic en el icono de la extension, abre "Configurar perfil", rellena tus datos y guarda.
5. En una oferta de empleo, sube primero tu CV y despues pulsa `Alt+Shift+F` (o abre el popup y haz clic en "Rellenar formulario").

La extension esta pensada para lanzarse tras adjuntar el CV en la candidatura, de forma que el sistema ATS nativo del portal ya haya rellenado la mayor parte de la informacion y la extension complete los campos restantes. Si el portal ha autocompletado mal algun dato desde tu CV, marca "Sobrescribir campos ya rellenos" en el popup y vuelve a ejecutarlo.

## Tests

```bash
node --test tests/engine.test.js
```

Tambien puedes abrir `tests/playground.html` en el navegador para probar distintos controles en local (para archivos `file://`, activa "Permitir acceso a URL de archivo" en los detalles de la extension).

## Licencia

[MIT](LICENSE)

---

**Aviso:** esta extension solo ayuda a rellenar formularios con los datos que has guardado en tu perfil local, pero un humano debe revisar siempre todos los campos antes de enviar cualquier candidatura. Presta especial atencion y verifica manualmente las preguntas sobre visado, patrocinio y legalidad para trabajar en el pais de la oferta.
