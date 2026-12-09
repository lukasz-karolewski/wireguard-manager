"use client";

import type React from "react";
import { type ComponentPropsWithoutRef, useState } from "react";

interface AccordionProps extends ComponentPropsWithoutRef<"div"> {
  actions?: React.ReactNode;
  children?: React.ReactNode;
  header: React.ReactNode | string;
  isInitiallyOpen?: boolean;
}

import { Transition } from "@headlessui/react";

const Accordion: React.FC<AccordionProps> = ({ actions, children, className, header, isInitiallyOpen = false }) => {
  const [isOpen, setIsOpen] = useState(isInitiallyOpen);

  const toggleAccordion = () => {
    setIsOpen(!isOpen);
  };

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-4 px-5 py-4">
        <button
          aria-expanded={isOpen}
          className="min-w-0 flex-1 rounded-md text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          onClick={toggleAccordion}
          type="button"
        >
          {typeof header === "string" ? <h2 className="text-subheading font-semibold text-ink">{header}</h2> : header}
        </button>
        {actions && <div className="shrink-0">{actions}</div>}
      </div>
      <Transition
        enter="transition-all duration-200 ease-out"
        enterFrom="max-h-0 opacity-0"
        enterTo="max-h-screen opacity-100"
        leave="transition-all duration-200 ease-in"
        leaveFrom="max-h-screen opacity-100"
        leaveTo="max-h-0 opacity-0"
        show={isOpen}
      >
        <div className="overflow-hidden">{children}</div>
      </Transition>
    </div>
  );
};

export default Accordion;
