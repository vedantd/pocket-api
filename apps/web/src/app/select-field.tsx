"use client";

import * as Select from "@radix-ui/react-select";
import { useCallback, useState } from "react";
import "./select-field.css";

type Option = { value: string; label: string };

export function SelectField({
  label,
  name,
  options,
  defaultValue = "",
  value: controlledValue,
  onValueChange,
  placeholder,
  required = false,
  disabled = false,
}: {
  label: string;
  name?: string;
  options: readonly Option[];
  defaultValue?: string;
  value?: string;
  onValueChange?: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
}) {
  const [localValue, setLocalValue] = useState(defaultValue);
  const value = controlledValue ?? localValue;

  function changeValue(next: string) {
    if (controlledValue === undefined) setLocalValue(next);
    onValueChange?.(next);
  }
  const [portalContainer, setPortalContainer] = useState<HTMLElement | null>(
    null,
  );
  const triggerRef = useCallback((node: HTMLButtonElement | null) => {
    // Native modal dialogs make elements outside their top layer inert.
    setPortalContainer(node?.closest("dialog") ?? null);
  }, []);

  return (
    <Select.Root
      value={value}
      onValueChange={changeValue}
      disabled={disabled}
      required={required}
    >
      {name && (
        <input type="hidden" name={name} value={value} disabled={disabled} />
      )}
      <Select.Trigger
        ref={triggerRef}
        className="ds-select-trigger"
        aria-label={label}
      >
        <Select.Value placeholder={placeholder} />
        <Select.Icon className="ds-select-icon">
          <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="m4 6 4 4 4-4" />
          </svg>
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal container={portalContainer}>
        <Select.Content
          className="ds-select-menu"
          position="popper"
          align="start"
          sideOffset={5}
          collisionPadding={12}
        >
          <Select.Viewport className="ds-select-viewport">
            {options.map((option) => (
              <Select.Item
                className="ds-select-item"
                key={option.value}
                value={option.value}
              >
                <Select.ItemText>{option.label}</Select.ItemText>
                <Select.ItemIndicator className="ds-select-check">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 16 16"
                    width="16"
                    height="16"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.7"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="m3 8 3 3 7-7" />
                  </svg>
                </Select.ItemIndicator>
              </Select.Item>
            ))}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
