"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { OAUTH_SCOPES } from "@/lib/oauth/scopes";
import { RiAlertLine, RiShieldCheckLine } from "@remixicon/react";
import { useState, useTransition } from "react";
import { approveConsent, denyConsent } from "./actions";

interface ConsentFormProps {
  query: string;
  client: {
    name: string;
    uri: string | null;
    logoUri: string | null;
    /** Host that published the client's metadata document, if any. */
    verifiedDomain: string | null;
  };
  redirectHost: string;
  userEmail: string;
  companies: { id: string; name: string }[];
  defaultCompanyId: string;
  requestedScopes: string[];
}

export function ConsentForm({
  query,
  client,
  redirectHost,
  userEmail,
  companies,
  defaultCompanyId,
  requestedScopes,
}: ConsentFormProps) {
  const scopes = OAUTH_SCOPES.filter((s) => requestedScopes.includes(s.name));
  const [companyId, setCompanyId] = useState(
    companies.some((c) => c.id === defaultCompanyId)
      ? defaultCompanyId
      : companies[0]?.id ?? "",
  );
  const [selected, setSelected] = useState<string[]>(scopes.map((s) => s.name));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = (action: () => ReturnType<typeof approveConsent>) =>
    startTransition(async () => {
      setError(null);
      const result = await action();
      if ("error" in result) {
        setError(result.error);
        return;
      }
      window.location.assign(result.redirectUrl);
    });

  const toggle = (name: string, checked: boolean) =>
    setSelected((prev) =>
      checked ? [...prev, name] : prev.filter((s) => s !== name),
    );

  return (
    <div className="flex flex-col gap-y-5">
      <div className="text-center">
        <h1 className="text-xl font-semibold">
          {client.name} wants to access your cap table
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Signed in as <span className="font-medium">{userEmail}</span>
        </p>
        {client.verifiedDomain ? (
          <p className="mt-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
            <RiShieldCheckLine className="h-4 w-4 text-teal-600" />
            Published by {client.verifiedDomain}
          </p>
        ) : (
          <p className="mt-2 inline-flex items-center gap-1 text-xs text-amber-700">
            <RiAlertLine className="h-4 w-4" />
            This app registered itself and has not been verified. Only continue
            if you started this connection.
          </p>
        )}
      </div>

      <fieldset className="flex flex-col gap-y-2">
        <legend className="mb-2 text-sm font-medium">Company</legend>
        <p className="-mt-1 mb-1 text-xs text-muted-foreground">
          The app can only access the one company you choose. Connect again to
          grant another company.
        </p>
        <RadioGroup value={companyId} onValueChange={setCompanyId}>
          {companies.map((c) => (
            <div key={c.id} className="flex items-center gap-x-2">
              <RadioGroupItem value={c.id} id={`company-${c.id}`} />
              <Label htmlFor={`company-${c.id}`}>{c.name}</Label>
            </div>
          ))}
        </RadioGroup>
      </fieldset>

      <fieldset className="flex flex-col gap-y-3">
        <legend className="mb-2 text-sm font-medium">Permissions</legend>
        <p className="-mt-1 text-xs text-muted-foreground">
          The app can never do more than your own role in the company allows. If
          your role changes, the app&apos;s access changes with it.
        </p>
        {scopes.map((s) => (
          <div key={s.name} className="flex items-start gap-x-3">
            <Checkbox
              id={`scope-${s.name}`}
              checked={selected.includes(s.name)}
              onCheckedChange={(v) => toggle(s.name, v === true)}
            />
            <div className="grid gap-0.5 leading-none">
              <Label
                htmlFor={`scope-${s.name}`}
                className="flex items-center gap-2"
              >
                {s.title}
                {s.access === "write" && <Badge variant="warning">write</Badge>}
              </Label>
              <p className="text-xs text-muted-foreground">{s.description}</p>
            </div>
          </div>
        ))}
      </fieldset>

      <p className="text-xs text-muted-foreground">
        After you allow access you will be sent to{" "}
        <span className="font-medium text-foreground">{redirectHost}</span>. You
        can revoke access at any time in Settings › Connected apps.
      </p>

      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <div className="flex gap-x-3">
        <Button
          type="button"
          variant="outline"
          className="flex-1"
          disabled={pending}
          onClick={() => submit(() => denyConsent({ query }))}
        >
          Cancel
        </Button>
        <Button
          type="button"
          className="flex-1"
          loading={pending}
          disabled={pending || !companyId || selected.length === 0}
          onClick={() =>
            submit(() => approveConsent({ query, companyId, scopes: selected }))
          }
        >
          Allow access
        </Button>
      </div>
    </div>
  );
}
