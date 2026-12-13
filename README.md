<p align="center">
  <img src="docs/logo.png" alt="Job Autofill Local logo" width="128" height="128">
</p>

<h1 align="center">Job Autofill Local (EN/ES)</h1>

<p align="center">
  Fill job applications in one click, 100% locally with no external AI.<br>
  <img alt="Manifest V3" src="https://img.shields.io/badge/Manifest-V3-2563eb">
  <img alt="Chrome | Brave" src="https://img.shields.io/badge/Chrome%20%7C%20Brave-supported-16a34a">
  <img alt="EN | ES" src="https://img.shields.io/badge/languages-EN%20%7C%20ES-334155">
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-0f172a"></a>
</p>

<p align="center">
  <strong>English</strong> | <a href="README.es.md">Espanol</a>
</p>

Manifest V3 extension for Chrome and Brave that fills job applications in English and Spanish locally and deterministically. It uses no external AI and sends nothing outside your browser; your profile and stored CV live only in `chrome.storage.local`.

## Why use it

<p align="center">
  <img src="docs/use-case.png" alt="Before and after using Job Autofill Local on the exact same form: ATS auto-parse puts the first surname in Middle Name, duplicates the phone prefix inside a 9-digit box, and leaves work history, visa, languages, and salary blank; pressing Alt+Shift+F repairs and fills fields locally in green and highlights missing required items in amber" width="860">
</p>

You drop your PDF into Workday or Greenhouse expecting it to autofill the form. Five seconds later, you are fixing your own name. Your second surname vanished or landed in the middle-name box, the phone field dropped your country prefix or hit a nine-digit limit, LinkedIn lost `https://`, and your work history came back blank.

Then you scroll down to everything your CV never included. You still have to answer right-to-work checks, visa sponsorship, notice period, whether you worked there before, US EEO disclosures, five separate dropdowns for one language, and custom React widgets that browser autofill leaves blank. Ten applications in, you have spent the evening fixing parser mistakes and clicking the same boxes.

`Job Autofill Local` handles the whole form inside your browser, without external AI or cloud servers:

1. Save your profile and standard CV once in `chrome.storage.local`.
2. Open a job posting and press `Alt+Shift+F` (or click **Rellenar formulario** in the popup).
3. The extension uploads your CV, waits for the ATS parser to settle, fixes mangled core fields without wiping work descriptions, and fills the remaining screening, EEO, language, and repeatable blocks.
4. Fields it completed turn **green**; required ones you still need to check turn **amber**. You review the rest and press **Submit** yourself.

## What it does

- Detects fields in English and Spanish by `label`, `aria-label`, `placeholder`, `name`, `id`, `autocomplete`, and `data-automation-id` (Workday, Greenhouse, Lever, Ashby, and similar portals), including inside iframes and open shadow DOM.
- Adapts name and surname layout to the form (`Full Name`, `First Name + Last Name`, or `Nombre + Primer apellido + Segundo apellido`, leaving `Middle Name` blank if you do not have one).
- Formats phone numbers based on adjacent country-code selectors, `maxlength`, or `pattern`, with a manual format override in the popup.
- Fills native dropdowns, custom ARIA selects, radios, checkboxes, language proficiency blocks, repeatable work and education sections, and common screening or EEO questions.
- Supports custom keyword rules (`keyword1|keyword2 -> answer`) and JSON profile export/import.
- **Built-in standard CV with 100% local parsing**: upload your resume once (PDF, DOCX, or TXT) in the extension options. It stays in `chrome.storage.local` to auto-attach on applications and pre-fill safe profile fields (name, email, phone, links, location, languages, education, and experience) without touching sensitive screening questions.
- Includes post-ATS correction to repair misparsed core fields after CV upload (two surnames, phone, URLs, location) without overwriting work history descriptions or open-ended answers.
- Optionally (Advanced section), supports a **Local Bridge** (`127.0.0.1` / `localhost`, disabled by default) for matching multiple local CVs by company/role or inserting saved answer snippets.
- Skips password inputs, CAPTCHAs, and newsletter/marketing checkboxes. Never clicks submit, and highlights filled fields in green and missing required fields in amber.

## Installation and usage

1. Download or clone this repository.
2. Open `chrome://extensions` or `brave://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select the project folder.
4. Click the extension icon, open **Configurar perfil** (the extension UI is currently in Spanish), and upload your standard CV (PDF, DOCX, or TXT) in the top card. The extension stores it locally and fills the safe profile fields automatically.
5. Review the extracted details, fill in the remaining questions (work authorization, visa sponsorship, preferences, etc.), and click **Guardar perfil**.
6. On any job posting, press `Alt+Shift+F` (or open the popup and click **Rellenar formulario**). The extension attaches your stored CV, waits for the portal's ATS parser, corrects misparsed core fields, and fills the rest.

To attach a different CV on a specific application, choose **No subir CV en esta ejecucion** in the popup (or upload your file manually first and then run `Alt+Shift+F`). If the portal autofilled something incorrectly, check **Sobrescribir campos ya rellenos** in the popup and run it again.

## Tests

```bash
node --test tests/engine.test.js
```

You can also open `tests/playground.html` in your browser to test form controls locally (for `file://` URLs, enable **Allow access to file URLs** in the extension details).

## License

[MIT](LICENSE)

---

**Disclaimer:** this extension only helps fill forms using the data saved in your local profile; a human must always review every field before submitting any application. Pay special attention to and manually verify questions about visa sponsorship, work authorization, and legal right to work in the job's country.
