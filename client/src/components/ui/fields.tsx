"use client";

import { ChevronDown } from "lucide-react";
import {
  Children,
  isValidElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

const fieldStyle =
  "block min-h-12 w-full min-w-0 rounded-xl border border-input bg-background/40 px-4 transition-colors focus:border-primary focus:bg-card py-2 text-base text-card-foreground placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground aria-invalid:border-destructive aria-invalid:outline-destructive md:text-sm";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input data-slot="input" className={cn(fieldStyle, className)} {...props} />;
}

export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(fieldStyle, "min-h-24 resize-y", className)}
      {...props}
    />
  );
}

export function NativeSelect({ className, ...props }: ComponentProps<"select">) {
  return (
    <span className="relative block min-w-0">
      <select
        data-slot="native-select"
        className={cn(fieldStyle, "appearance-none truncate pr-10", className)}
        {...props}
      />
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </span>
  );
}

type SelectOption = {
  value: string;
  label: string;
  disabled: boolean;
};

type DropdownPosition = {
  left: number;
  top: number;
  width: number;
  maxHeight: number;
};

function optionText(value: ReactNode) {
  return typeof value === "string" || typeof value === "number" ? String(value) : "";
}

function selectOptions(children: ReactNode): SelectOption[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement(child)) return [];
    const element = child as ReactElement<ComponentProps<"option">>;
    if (element.type !== "option") return [];
    const label = optionText(element.props.children);
    return [{
      value:
        element.props.value === undefined
          ? label
          : String(element.props.value),
      label,
      disabled: Boolean(element.props.disabled),
    }];
  });
}

export function DropdownSelect({
  children,
  className,
  value,
  defaultValue,
  onChange,
  disabled,
  required,
  name,
  id,
  form,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  "aria-label": ariaLabel,
  "aria-labelledby": ariaLabelledBy,
  onInvalid,
  style,
  ...props
}: ComponentProps<"select">) {
  const options = useMemo(() => selectOptions(children), [children]);
  const initial = value === undefined ? defaultValue : value;
  const [localValue, setLocalValue] = useState(
    initial === undefined ? "" : String(initial),
  );
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState<DropdownPosition>({
    left: 0,
    top: 0,
    width: 0,
    maxHeight: 280,
  });
  const triggerRef = useRef<HTMLButtonElement>(null);
  const nativeRef = useRef<HTMLSelectElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const typeahead = useRef({ text: "", time: 0 });
  const reactId = useId();
  const listboxId = `dropdown-listbox-${reactId.replace(/:/g, "")}`;
  const selectedValue = value === undefined ? localValue : String(value);
  const selectedIndex = options.findIndex((option) => option.value === selectedValue);
  const selectedLabel =
    options[selectedIndex]?.label ?? options.find((option) => option.value === "")?.label ??
    "Select an option";

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const menu = menuRef.current;
    if (!trigger || !menu) return;
    const rect = trigger.getBoundingClientRect();
    const gap = 8;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const width = Math.min(rect.width, viewportWidth - 16);
    const left = Math.max(8, Math.min(rect.left, viewportWidth - width - 8));
    const availableBelow = Math.max(0, viewportHeight - rect.bottom - gap);
    const availableAbove = Math.max(0, rect.top - gap);
    const menuHeight = menu.offsetHeight || 280;
    const below =
      availableBelow >= menuHeight ||
      (availableBelow >= availableAbove && availableBelow > 0);
    const available = below ? availableBelow : availableAbove;
    const maxHeight = Math.min(280, available);
    const top = below
      ? rect.bottom + gap
      : Math.max(8, rect.top - Math.min(menuHeight, maxHeight) - gap);
    setPosition({ left, top, width, maxHeight });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const frame = requestAnimationFrame(updatePosition);
    return () => cancelAnimationFrame(frame);
  }, [open, options.length, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (
        target instanceof Node &&
        !triggerRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      )
        setOpen(false);
    };
    const update = () => updatePosition();
    window.addEventListener("scroll", update, true);
    window.addEventListener("resize", update);
    document.addEventListener("pointerdown", closeOutside);
    return () => {
      window.removeEventListener("scroll", update, true);
      window.removeEventListener("resize", update);
      document.removeEventListener("pointerdown", closeOutside);
    };
  }, [open, updatePosition]);

  function choose(index: number) {
    const option = options[index];
    if (!option || option.disabled) return;
    setLocalValue(option.value);
    const select = nativeRef.current;
    if (select) {
      select.value = option.value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    }
    setOpen(false);
    triggerRef.current?.focus();
  }

  function moveActive(direction: number, start = activeIndex) {
    let next = start;
    for (let count = 0; count < options.length; count++) {
      next = (next + direction + options.length) % options.length;
      if (!options[next]?.disabled) {
        setActiveIndex(next);
        const option = optionRefs.current[next];
        if (option && menuRef.current) {
          const top = option.offsetTop;
          const bottom = top + option.offsetHeight;
          if (top < menuRef.current.scrollTop)
            menuRef.current.scrollTop = top;
          else if (bottom > menuRef.current.scrollTop + menuRef.current.clientHeight)
            menuRef.current.scrollTop = bottom - menuRef.current.clientHeight;
        }

        break;
      }
    }
  }

  function openDropdown() {
    const enabled = options.findIndex((option) => !option.disabled);
    setActiveIndex(
      selectedIndex >= 0 && !options[selectedIndex]?.disabled
        ? selectedIndex
        : enabled >= 0 ? enabled : 0,
    );
    setOpen(true);
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
      return;
    }
    if (event.key === "Tab") {
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) {
        openDropdown();
        const start =
          selectedIndex >= 0 && !options[selectedIndex]?.disabled
            ? selectedIndex
            : options.findIndex((option) => !option.disabled);
        moveActive(event.key === "ArrowDown" ? 1 : -1, start);
      } else {
        moveActive(event.key === "ArrowDown" ? 1 : -1);
      }
      return;
    }
    if (open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      choose(activeIndex);
      return;
    }
    if (!open && (event.key === "Enter" || event.key === " ")) {
      event.preventDefault();
      openDropdown();
      return;
    }
    if (event.key === "Home" || event.key === "End") {
      event.preventDefault();
      const indexes = options
        .map((option, index) => ({ option, index }))
        .filter(({ option }) => !option.disabled);
      const next = event.key === "Home" ? indexes[0]?.index : indexes.at(-1)?.index;
      if (next !== undefined) setActiveIndex(next);
      return;
    }
    if (event.key.length === 1 && /\S/.test(event.key)) {
      const now = event.timeStamp;
      const text =
        now - typeahead.current.time > 700
          ? event.key.toLowerCase()
          : typeahead.current.text + event.key.toLowerCase();
      typeahead.current = { text, time: now };
      const match = options.findIndex(
        (option, index) =>
          !option.disabled &&
          option.label.toLowerCase().startsWith(text) &&
          (open || index !== selectedIndex),
      );
      if (match >= 0) {
        setActiveIndex(match);
        if (!open) openDropdown();
      }
    }
  }

  const menu =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            ref={menuRef}
            id={listboxId}
            role="listbox"
            aria-label={ariaLabel ? `${ariaLabel} options` : "Options"}
            className="fixed overflow-y-auto rounded-xl border border-border bg-card py-1 text-card-foreground shadow-floating"
            style={{
              left: position.left,
              top: position.top,
              width: position.width,
              maxHeight: position.maxHeight,
              zIndex: 100,
            }}
            data-testid="dropdown-listbox"
          >
            {options.map((option, index) => (
              <button
                key={`${option.value}-${index}`}
                ref={(element) => {
                  optionRefs.current[index] = element;
                }}
                id={`${listboxId}-option-${index}`}
                type="button"
                role="option"
                aria-selected={option.value === selectedValue}
                disabled={option.disabled}
                tabIndex={-1}
                className={cn(
                  "flex min-h-11 w-full items-center px-3 text-left text-sm transition-colors",
                  index === activeIndex && "bg-muted",
                  option.value === selectedValue && "font-semibold text-primary",
                  option.disabled && "cursor-not-allowed opacity-50",
                )}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(index)}
              >
                {option.label}
              </button>
            ))}
          </div>,
          document.body,
        )
      : null;

  return (
    <span className="relative block min-w-0">
      <select
        ref={nativeRef}
        {...props}
        name={name}
        id={id ? `${id}-native` : `${reactId}-native`}
        value={selectedValue}
        required={required}
        disabled={disabled}
        form={form}
        onChange={(event) => {
          setLocalValue(event.target.value);
          onChange?.(event);
        }}
        onInvalid={onInvalid}
        aria-hidden="true"
        tabIndex={-1}
        className="sr-only"
      >
        {children}
      </select>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        aria-controls={listboxId}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-activedescendant={
          open ? `${listboxId}-option-${activeIndex}` : undefined
        }
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        aria-describedby={ariaDescribedBy}
        aria-invalid={ariaInvalid}
        aria-required={required || undefined}
        disabled={disabled}
        onKeyDown={handleKeyDown}
        style={style}
        className={cn(fieldStyle, "appearance-none truncate pr-10 text-left", className)}
        onClick={() => open ? setOpen(false) : openDropdown()}
      >
        {selectedLabel}
      </button>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2 text-muted-foreground"
      />
      {menu}
    </span>
  );
}
