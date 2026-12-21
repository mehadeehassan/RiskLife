"use client";

import { useMasterData, type Choices } from "@/lib/master-data";

import {
  ArrowRight,
  Check,
  CircleCheck,
  CircleX,
  Clock3,
  Copy,
  Droplet,
  FormInput,
  LoaderCircle,
  MousePointerClick,
  Palette,
  RotateCcw,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Container } from "@/components/container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, NativeSelect, Textarea } from "@/components/ui/fields";

const swatches = [
  ["Cranberry", "primary", "bg-primary text-white"],
  ["Ink", "foreground", "bg-foreground text-white"],
  ["Slate", "muted-foreground", "bg-muted-foreground text-white"],
  ["Border", "border", "bg-border text-foreground"],
  ["Success", "success", "bg-success text-white"],
  ["Warning", "warning", "bg-warning text-white"],
  ["Information", "info", "bg-info text-white"],
  ["Destructive", "destructive", "bg-destructive text-white"],
] as const;

function SectionTitle({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <h2 className="flex items-center gap-2.5 text-xl lg:text-section font-semibold tracking-tight">
      <Icon aria-hidden="true" className="size-5 text-primary" />
      {children}
    </h2>
  );
}

function ColorPalette() {
  const [values, setValues] = useState<string[]>([]);
  const [feedback, setFeedback] = useState("");

  const readPalette = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const styles = getComputedStyle(node);
    setValues(
      swatches.map(([, token]) =>
        styles
          .getPropertyValue("--" + token)
          .trim()
          .toUpperCase(),
      ),
    );
  }, []);

  async function copyColor(value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setFeedback(value + " copied");
    } catch {
      setFeedback("Copy manually: " + value);
    }
  }

  return (
    <Card>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
        <SectionTitle icon={Palette}>Color palette</SectionTitle>
        <span role="status" className="text-sm text-muted-foreground">
          {feedback || "Select a color to copy its hex code"}
        </span>
      </div>
      <div ref={readPalette} className="grid grid-cols-2 gap-4 sm:grid-cols-4 lg:grid-cols-8">
        {swatches.map(([label, token, background], index) => (
          <div key={token}>
            <button
              type="button"
              aria-label={"Copy " + label + " " + (values[index] ?? "")}
              className={`flex h-12 w-full items-end justify-end rounded-md p-2 hover:opacity-90 sm:h-16 ${background}`}
              onClick={() => copyColor(values[index])}
            >
              {feedback === values[index] + " copied" ? <Check size={16} /> : <Copy size={15} />}
            </button>
            <p className="mt-2.5 text-sm font-semibold">{label}</p>
            <p className="min-h-5 font-mono text-xs leading-5 text-muted-foreground">
              {values[index]}
            </p>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Controls({ data }: { data: Choices }) {
  const [action, setAction] = useState("");

  return (
    <Card className="space-y-6">
      <SectionTitle icon={MousePointerClick}>Buttons & badges</SectionTitle>
      <div>
        <div className="mb-3 flex flex-wrap justify-between gap-1 text-sm">
          <h3 className="font-medium">Button variants</h3>
          <span role="status" className="text-muted-foreground">
            {action}
          </span>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setAction("Primary selected")}>
            Primary <ArrowRight />
          </Button>
          <Button variant="secondary" onClick={() => setAction("Secondary selected")}>
            Secondary
          </Button>
          <Button variant="outline" onClick={() => setAction("Outline selected")}>
            Outline
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setAction("Ghost selected")}>
            Ghost
          </Button>
          <Button variant="destructive" onClick={() => setAction("Destructive selected")}>
            <Trash2 /> Destructive
          </Button>
          <Button disabled>Disabled</Button>
        </div>
      </div>
      <div className="border-t pt-5">
        <h3 className="mb-3 text-sm font-medium">Status badges</h3>
        <div className="flex flex-wrap gap-2">
          <Badge variant="warning">
            <Clock3 /> Pending
          </Badge>
          <Badge variant="info">
            <LoaderCircle /> In progress
          </Badge>
          <Badge variant="success">
            <CircleCheck /> Done
          </Badge>
          <Badge variant="destructive">
            <CircleX /> Canceled
          </Badge>
        </div>
      </div>
      <fieldset className="min-w-0 border-t">
        <legend className="float-left mb-3 w-full pt-5 text-sm font-medium">Blood group</legend>
        <div className="clear-both grid grid-cols-4 gap-2 sm:grid-cols-8 md:grid-cols-4 lg:grid-cols-8">
          {data.bloodGroups.map(({ label: group }, index) => (
            <label key={group} className="cursor-pointer">
              <input
                type="radio"
                name="blood-group"
                value={group}
                defaultChecked={index === 0}
                className="peer sr-only"
              />
              <span className="grid min-h-11 place-items-center rounded-md border border-input text-sm font-semibold hover:border-primary peer-checked:border-primary peer-checked:bg-primary/5 peer-checked:text-primary peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring">
                {group}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
    </Card>
  );
}

function Fields({ data }: { data: Choices }) {
  const [district, setDistrict] = useState("");
  const [upazila, setUpazila] = useState("");
  const areas = data.upazilas.filter((a) => a.districtId === district);
  const label =
    "grid min-w-0 gap-2 text-sm font-medium [&_input]:font-normal [&_select]:font-normal [&_textarea]:font-normal";

  return (
    <Card className="space-y-6">
      <SectionTitle icon={FormInput}>Form controls</SectionTitle>
      <label className={label}>
        Full name
        <Input placeholder="Enter your full name" autoComplete="off" />
      </label>
      <div className="grid gap-4 sm:grid-cols-2 md:grid-cols-1 lg:grid-cols-2">
        <label className={label}>
          District
          <NativeSelect
            value={district}
            onChange={(event) => {
              setDistrict(event.target.value);
              setUpazila("");
            }}
          >
            <option value="">Select district</option>
            {data.districts.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </NativeSelect>
        </label>
        <label className={label}>
          Upazila
          <NativeSelect
            disabled={!district}
            value={upazila}
            onChange={(event) => setUpazila(event.target.value)}
          >
            <option value="">Select upazila</option>
            {areas.map((item) => (
              <option key={item.code} value={item.code}>
                {item.name}
              </option>
            ))}
          </NativeSelect>
        </label>
      </div>
      <label className={label}>
        Message
        <Textarea placeholder="Write a short message…" rows={4} />
      </label>
    </Card>
  );
}

export function DesignPreview() {
  const { data, notice } = useMasterData();
  const [version, setVersion] = useState(0);

  return (
    <>
      <header className="border-b bg-surface">
        <Container className="flex min-h-18 flex-wrap items-center justify-between gap-2 py-3">
          <div className="flex items-center gap-2">
            <span className="relative">
              <Droplet aria-hidden="true" className="size-9 fill-primary text-primary" />
              <span
                aria-hidden="true"
                className="absolute inset-x-0 top-1 text-center text-xl font-bold text-primary-foreground"
              >
                +
              </span>
            </span>
            <span className="text-2xl font-bold tracking-tight">RiskLife</span>
            <span className="ml-3 hidden border-l pl-5 text-sm font-medium text-muted-foreground sm:block">
              Design system
            </span>
          </div>
          <Badge>
            <span className="size-2 rounded-full bg-success" /> Development preview
          </Badge>
        </Container>
      </header>
      <main>
        <Container className="py-8 sm:py-12">
          <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h1 className="text-page font-bold tracking-tight">Component library</h1>
              <p className="mt-2 text-muted-foreground">
                Colors, controls, and states for the RiskLife interface.
              </p>
            </div>
            <Button variant="outline" onClick={() => setVersion((value) => value + 1)}>
              <RotateCcw /> Reset preview
            </Button>
          </div>
          <div key={version} className="space-y-6">
            <ColorPalette />
            <div className="grid gap-6 md:grid-cols-2">
              {data ? <Controls data={data} /> : notice}
              {data && <Fields data={data} />}
            </div>
          </div>
        </Container>
      </main>
    </>
  );
}
