"use client";

import { MagnifyingGlassIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";

import { searchAction } from "~/app/actions";
import { controlClassName } from "~/components/ui/field-styles";
import { cn } from "~/lib/cn";

interface ClientSearchProps {
  defaultValue?: string;
}

export function ClientSearch({ defaultValue }: ClientSearchProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const timerRef = useRef<NodeJS.Timeout | undefined>(undefined);
  const searchParams = useSearchParams();
  const router = useRouter();

  const [searchValue, setSearchValue] = useState(defaultValue ?? "");
  const showOnlyMine = searchParams.get("showOnlyMine");

  function handleInput() {
    const currentValue = inputRef.current?.value ?? "";
    setSearchValue(currentValue);

    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      formRef.current?.requestSubmit();
    }, 500);
  }

  function handleClear() {
    if (inputRef.current) {
      inputRef.current.value = "";
      setSearchValue("");
    }

    // Clear search immediately
    const params = new URLSearchParams(searchParams.toString());
    params.delete("search");
    router.push(`/?${params.toString()}`);
  }

  return (
    <form action={(formData) => searchAction(formData)} className="w-full md:w-64" ref={formRef}>
      <div className="relative w-full">
        <MagnifyingGlassIcon
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink-muted"
        />
        <input
          aria-label="Search clients"
          autoFocus
          className={cn(controlClassName, "h-9 pr-9 pl-9")}
          defaultValue={defaultValue ?? ""}
          name="search"
          onInput={handleInput}
          placeholder="Search clients"
          ref={inputRef}
          type="text"
        />
        {searchValue && (
          <button
            aria-label="Clear search"
            className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-1 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink"
            onClick={handleClear}
            type="button"
          >
            <XMarkIcon className="size-4" />
          </button>
        )}
      </div>
      {showOnlyMine && <input name="showOnlyMine" type="hidden" value={showOnlyMine} />}
    </form>
  );
}
