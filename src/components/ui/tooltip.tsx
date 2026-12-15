"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";

import { cn } from "@/lib/utils";

const TooltipProvider = TooltipPrimitive.Provider;

const Tooltip = TooltipPrimitive.Root;

const TooltipTrigger = TooltipPrimitive.Trigger;

const TooltipContent = React.forwardRef<
  React.ElementRef<typeof TooltipPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TooltipPrimitive.Content>
>(({ className, sideOffset = 7, children, ...props }, ref) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Content
      ref={ref}
      sideOffset={sideOffset}
      collisionPadding={12}
      className={cn(
        "tnc-tooltip z-50 animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 origin-(--radix-tooltip-content-transform-origin)",
        className,
      )}
      {...props}
    >
      {children}
      <TooltipPrimitive.Arrow className="tnc-tooltip-arrow" width={16} height={8} />
    </TooltipPrimitive.Content>
  </TooltipPrimitive.Portal>
));
TooltipContent.displayName = TooltipPrimitive.Content.displayName;

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };

export function MouseHint({
  children,
  content,
  side = "bottom",
  toggleOnPress = false,
}: {
  children: React.ReactElement;
  content?: React.ReactNode;
  side?: "top" | "bottom";
  toggleOnPress?: boolean;
}) {
  const [mode, setMode] = React.useState<"closed" | "preview" | "pinned">("closed");
  const press = React.useRef({ mouse: false, pinned: false });
  if (!content) return children;
  const open = mode !== "closed";
  // Radix closes a tooltip on pointer-down, before click. Remember the state
  // at press time so a second tap closes it without starting a new preview.
  const toggle = (pinned: boolean) => setMode(pinned ? "closed" : "pinned");
  return (
    <TooltipProvider delayDuration={260}>
      <Tooltip open={open} onOpenChange={(next) => setMode(next ? "preview" : "closed")}>
        <TooltipTrigger
          asChild
          tabIndex={0}
          role={toggleOnPress && children.type !== "tr" ? "button" : undefined}
          aria-expanded={toggleOnPress ? open : undefined}
          onPointerDown={(event) => {
            press.current = { mouse: event.pointerType === "mouse", pinned: mode === "pinned" };
          }}
          onClick={(event) => {
            if (!toggleOnPress) return;
            // Mouse users can hover for the hint and click the summary for history.
            // Touch and keyboard users need a separate action on the value itself.
            if (event.detail && press.current.mouse && event.currentTarget.closest("summary"))
              return;
            event.preventDefault();
            event.stopPropagation();
            toggle(event.detail ? press.current.pinned : mode === "pinned");
          }}
          onKeyDown={(event) => {
            if (!toggleOnPress || (event.key !== "Enter" && event.key !== " ")) return;
            event.preventDefault();
            event.stopPropagation();
            if (!event.repeat) toggle(mode === "pinned");
          }}
        >
          {children}
        </TooltipTrigger>
        <TooltipContent side={side}>{content}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
