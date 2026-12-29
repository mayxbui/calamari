# Autofill test forms

Hand-written pages that mimic the structure of each job board's application form.
They are not copies of real pages. Each sets `window.__submitted = true` if the
form is submitted, so tests can assert that autofill never does that.

Observed on one public posting per board (December 2026):

| Board | Standard fields | Awkward parts |
|---|---|---|
| Greenhouse | `first_name`, `last_name`, `email`, `phone`; custom `question_<id>` | Dropdowns are comboboxes (type, then pick); phone has a country picker; separate resume and cover letter uploads; reCAPTCHA; often embedded in a company page as an iframe |
| Lever | One full `name` field, `email`, `phone`, `location`, `org`, `urls[...]` | Location autocomplete fills a hidden field; custom `cards[...]` radios, checkboxes, selects; hCaptcha; the visible submit control is `type="button"` |
| Ashby | `_systemfield_name`, `_systemfield_email`, `_systemfield_resume`; other names are random ids | Yes/No are buttons; location is a combobox; upload buttons are `type="submit"`; reCAPTCHA |

Because of the last two rows, autofill must never click a button based on its
type. It clicks only controls it has positively identified as part of a field.
