import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md border font-semibold transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:size-4",
  {
    variants: {
      variant: {
        primary:
          "border-transparent bg-primary text-primary-foreground enabled:hover:bg-primary/90",
        secondary: "border-border bg-secondary text-secondary-foreground enabled:hover:bg-border",
        outline: "border-input bg-card text-card-foreground enabled:hover:bg-muted",
        ghost: "border-transparent text-foreground enabled:hover:bg-muted",
        destructive:
          "border-transparent bg-destructive text-white enabled:hover:bg-destructive/90 dark:text-primary-foreground",
      },
      size: {
        sm: "min-h-11 px-3 text-sm",
        md: "min-h-11 px-5 text-sm",
        lg: "min-h-12 px-6 text-base",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;

export function Button({ variant, size, type = "button", className, ...props }: ButtonProps) {
  return (
    <button
      data-slot="button"
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
