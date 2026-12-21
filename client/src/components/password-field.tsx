"use client";
import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/fields";

export function PasswordField({ confirm = false, login = false }) {
  const [visible, setVisible] = useState(false);
  const name = confirm ? "confirm" : "password";
  const title = confirm ? "Confirm password" : "Password";
  return (
    <div className="grid min-w-0 gap-1.5 text-sm font-semibold [&_input]:font-normal">
      <label htmlFor={name}>{title}</label>
      <div className="relative">
        <Input
          required
          id={name}
          name={name}
          type={visible ? "text" : "password"}
          minLength={login ? undefined : 8}
          maxLength={128}
          autoComplete={login ? "current-password" : "new-password"}
          placeholder={
            login ? "Enter your password" : confirm ? "Repeat password" : "At least 8 characters"
          }
          className="pr-11"
        />
        <Button
          variant="ghost"
          size="sm"
          className="absolute inset-y-0 right-0 text-muted-foreground"
          aria-label={`${visible ? "Hide" : "Show"} ${title.toLowerCase()}`}
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? <EyeOff /> : <Eye />}
        </Button>
      </div>
    </div>
  );
}
