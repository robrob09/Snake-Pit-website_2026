export function enhancePartySelect(select) {
  const field = select.parentElement;
  const label = select.labels[0];
  const header = document.querySelector(".site-header");
  const trigger = document.createElement("button");
  const caption = document.createElement("span");
  const list = document.createElement("div");

  label.id = `${select.id}-label`;
  label.htmlFor = `${select.id}-trigger`;
  trigger.id = label.htmlFor;
  trigger.type = "button";
  trigger.className = "party-picker__trigger";
  trigger.setAttribute("role", "combobox");
  trigger.setAttribute("aria-labelledby", label.id);
  trigger.setAttribute("aria-expanded", "false");
  trigger.append(caption);

  list.id = `${select.id}-options`;
  list.className = "party-picker__list";
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-labelledby", label.id);
  list.hidden = true;
  trigger.setAttribute("aria-controls", list.id);
  field.append(trigger, list);
  select.hidden = true;

  let choices = [];
  let optionsKey;
  let displayedValue;
  let activeIndex = -1;
  let search = "";
  let lastTypedAt = 0;

  function fitList() {
    if (list.hidden) return;
    const bounds = trigger.getBoundingClientRect();
    const viewport = window.visualViewport;
    const viewportTop = viewport?.offsetTop ?? 0;
    const viewportBottom = viewportTop + (viewport?.height ?? window.innerHeight);
    const above = bounds.top - Math.max(viewportTop, header?.getBoundingClientRect().bottom ?? 0);
    const below = viewportBottom - bounds.bottom;
    const desired = Math.min(280, list.scrollHeight + 2);
    const showAbove = below < desired + 6 && above > below;
    field.toggleAttribute("data-above", showAbove);
    const height = Math.min(desired, Math.max(48, (showAbove ? above : below) - 6));
    list.style.setProperty("--party-picker-height", `${height}px`);
  }

  function highlight(index, scroll = true) {
    const next = Math.max(0, Math.min(index, choices.length - 1));
    choices[activeIndex]?.element.classList.remove("is-active");
    activeIndex = next;
    const { element } = choices[activeIndex];
    element.classList.add("is-active");
    trigger.setAttribute("aria-activedescendant", element.id);

    if (!scroll) return;
    if (element.offsetTop < list.scrollTop) {
      list.scrollTop = element.offsetTop;
    } else if (element.offsetTop + element.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = element.offsetTop + element.offsetHeight - list.clientHeight;
    }
  }

  function open(index = select.selectedIndex) {
    if (!choices.length) return;
    list.hidden = false;
    trigger.setAttribute("aria-expanded", "true");
    fitList();
    highlight(index);
  }

  function close() {
    if (list.hidden) return;
    choices[activeIndex]?.element.classList.remove("is-active");
    search = "";
    activeIndex = -1;
    list.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-activedescendant");
  }

  function commit(index) {
    const { value } = choices[index];
    close();
    if (displayedValue !== value) {
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  trigger.addEventListener("click", () => {
    if (list.hidden) open();
    else close();
  });

  trigger.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    const { key } = event;
    const isOpen = !list.hidden;
    if (key === "Tab") {
      if (isOpen) commit(activeIndex);
    } else if (key === "Escape" && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if ((key === "Enter" || key === " ") && isOpen) {
      event.preventDefault();
      commit(activeIndex);
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (isOpen) highlight(activeIndex + (key === "ArrowDown" ? 1 : -1));
      else open();
    } else if (key === "Home" || key === "End") {
      event.preventDefault();
      const index = key === "Home" ? 0 : choices.length - 1;
      if (isOpen) highlight(index);
      else open(index);
    } else if (/^[\p{L}\p{N}]$/u.test(key)) {
      event.preventDefault();
      const now = performance.now();
      search = (now - lastTypedAt < 650 ? search : "") + key.toLocaleLowerCase("ru");
      lastTypedAt = now;
      const index = choices.findIndex(({ terms }) => terms.some((term) => term.startsWith(search)));
      if (index >= 0) {
        if (isOpen) highlight(index);
        else open(index);
      }
    }
  });

  list.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    const option = event.target.closest("[role='option']");
    if (option && Number(option.dataset.index) !== activeIndex) highlight(Number(option.dataset.index), false);
  });

  list.addEventListener("click", (event) => {
    const option = event.target.closest("[role='option']");
    if (!option) return;
    commit(Number(option.dataset.index));
    trigger.focus({ preventScroll: true });
  });

  const closeFromOutside = (event) => {
    if (!field.contains(event.target)) close();
  };
  document.addEventListener("pointerdown", closeFromOutside);
  document.addEventListener("focusin", closeFromOutside);
  window.addEventListener("resize", fitList);

  function update(options, value) {
    const key = JSON.stringify(options);
    if (key === optionsKey && value === displayedValue) return;
    const activeValue = choices[activeIndex]?.value;
    if (key !== optionsKey) {
      choices = options.map(([optionValue, text, detail, note], index) => {
        const element = document.createElement("div");
        element.id = `${list.id}-${index}`;
        element.dataset.index = index;
        element.className = "party-picker__option";
        element.setAttribute("role", "option");
        element.textContent = text;
        const caption = [text, detail].filter(Boolean).join(" · ");
        if (detail) {
          const description = document.createElement("span");
          description.className = "party-picker__detail";
          description.textContent = detail;
          element.setAttribute("aria-label", note ? `${caption} · ${note}` : caption);
          element.append(description);
        }
        if (note) {
          const meta = document.createElement("span");
          meta.className = "party-picker__time";
          meta.textContent = note;
          element.append(meta);
        }
        const terms = [optionValue, text, detail ?? ""].map((term) => term.toLocaleLowerCase("ru"));
        return { value: optionValue, caption, element, terms };
      });
      list.replaceChildren(...choices.map(({ element }) => element));
      select.replaceChildren(...choices.map(({ caption, value }) => new Option(caption, value)));
      optionsKey = key;
      trigger.disabled = choices.length <= 1;
      if (trigger.disabled) close();
    }

    select.value = value;
    displayedValue = value;
    caption.textContent = choices[select.selectedIndex]?.caption ?? (choices.length > 1 ? "Выберите партию" : choices[0]?.caption);
    for (const choice of choices) {
      choice.element.setAttribute("aria-selected", String(choice.value === value));
    }
    if (!list.hidden) {
      fitList();
      const index = choices.findIndex((choice) => choice.value === activeValue);
      highlight(index < 0 ? select.selectedIndex : index);
    }
  }

  if (select.options.length) update(Array.from(select.options, ({ value, text }) => [value, text]), select.value);
  return update;
}
