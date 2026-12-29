import type { Frame, Page } from "playwright-core";

export type FieldType = "text" | "textarea" | "select" | "radio" | "checkbox" | "file" | "combobox" | "buttons";

export interface Field {
  /** Set on the element(s) as data-calamari-id. */
  id: string;
  type: FieldType;
  /** The input's type attribute, e.g. "email" or "tel". */
  inputType: string;
  label: string;
  /** The name or id attribute, which some boards keep stable. */
  key: string;
  required: boolean;
  options: string[];
  value: string;
}

/** Lists the fields of the application form. Reads the page and tags elements; it clicks nothing. */
export function scanFields(page: Page | Frame): Promise<Field[]> {
  return page.evaluate(() => {
    type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const clean = (text: string) => text.replace(/[*✱]/g, "").replace(/\s+/g, " ").trim();
    /** Text of an element without the text of the controls and choices inside it. */
    const ownText = (node: Element) => {
      const copy = node.cloneNode(true) as Element;
      copy.querySelectorAll("input,select,textarea,button,[role=listbox],label:has(input[type=radio]),label:has(input[type=checkbox])")
        .forEach((e) => e.remove());
      return clean(copy.textContent ?? "");
    };
    const labelOf = (el: Control) => {
      const label = el.labels?.[0];
      return clean((label && ownText(label)) || el.getAttribute("aria-label") || "");
    };
    const groupLabelOf = (el: Element) => {
      for (let node = el.parentElement; node && node.tagName !== "FORM"; node = node.parentElement) {
        if (!node.matches("label")) {
          const text = ownText(node.matches("fieldset") ? (node.querySelector("legend") ?? node) : node);
          if (text) return text;
        }
      }
      return "";
    };
    /** What a dropdown has selected. Text typed into it is not a selection. */
    const chosen = (input: HTMLInputElement) => {
      const control = input.closest(".select__control");
      if (!control) return input.dataset.value ?? input.value;
      return clean([...control.querySelectorAll(".select__single-value, .select__multi-value__label")].map((e) => e.textContent).join(", "));
    };
    const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";

    const fields: Field[] = [];
    const groups = new Map<string, Field>();
    let next = 0;
    for (const el of document.querySelectorAll<Control>("input, select, textarea")) {
      const inputType = el.type;
      if (["hidden", "submit", "button", "reset", "image", "password", "search"].includes(inputType)) continue;
      // Dropdown widgets keep a hidden twin input to hold "required"; it is not a field.
      if (el.getAttribute("aria-hidden") === "true") continue;
      const box = el.parentElement;
      const answerButtons = inputType === "checkbox" && !visible(el)
        ? [...(box?.querySelectorAll("button[type=button]") ?? [])].map((b) => clean(b.textContent ?? ""))
        : [];
      // File inputs are often visually hidden behind a styled button.
      if (inputType !== "file" && !visible(el) && answerButtons.length === 0) continue;

      const key = el.getAttribute("name") || el.id;
      const required = el.required || el.getAttribute("aria-required") === "true";
      const type: FieldType = answerButtons.length > 0 ? "buttons"
        : el.getAttribute("role") === "combobox" ? "combobox"
        : el.tagName === "SELECT" ? "select"
        : el.tagName === "TEXTAREA" ? "textarea"
        : inputType === "radio" || inputType === "checkbox" || inputType === "file" ? inputType
        : "text";

      if (type === "radio" || type === "checkbox") {
        const option = labelOf(el) || el.value;
        let group = groups.get(key);
        const single = type === "checkbox" && document.querySelectorAll(`input[name="${CSS.escape(key)}"]`).length < 2;
        if (!group) {
          group = { id: String(next++), type, inputType, key, required, options: [], value: "",
            label: single ? option : groupLabelOf(el) };
          groups.set(key, group);
          fields.push(group);
        }
        group.options.push(option);
        if ((el as HTMLInputElement).checked) group.value = group.value ? `${group.value}, ${option}` : option;
        el.dataset.calamariId = group.id;
        continue;
      }

      const options = el instanceof HTMLSelectElement
        ? [...el.options].filter((o) => o.value !== "").map((o) => clean(o.text))
        : answerButtons;
      const value = el instanceof HTMLSelectElement
        ? (el.value === "" ? "" : clean(el.selectedOptions[0]?.text ?? ""))
        : answerButtons.length > 0 ? ((el as HTMLInputElement).checked ? "Yes" : "")
        : type === "combobox" ? chosen(el as HTMLInputElement) : el.value;
      const id = String(next++);
      el.dataset.calamariId = id;
      fields.push({ id, type, inputType, key, required, options, value,
        label: type === "buttons" ? groupLabelOf(el) : labelOf(el) || groupLabelOf(el) });
      // Upload fields are often labelled only "Attach"; their id says what they are for.
      const added = fields[fields.length - 1]!;
      if (type === "file" && /^(attach|upload( file)?)?$/i.test(added.label)) added.label = key.replace(/[_-]+/g, " ").trim();
    }
    return fields;
  });
}
