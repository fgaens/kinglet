import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Check, Copy, ExternalLink } from "lucide-react";
import { useState, type ReactNode } from "react";
import { useDeviceSession } from "../../hooks/useDevice.ts";
import { serverInfoAtom } from "../../rpc/client.ts";
import { environmentAtom } from "../../state/environment.ts";
import { IconButton } from "../ui/Button.tsx";

export const repositoryUrl = "https://github.com/fgaens/kinglet";
export const licenseUrl = `${repositoryUrl}/blob/main/LICENSE`;

function Row(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2.5">
      <dt className="text-sm text-muted">{props.label}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-sm">{props.children}</dd>
    </div>
  );
}

function CopyButton(props: { readonly text: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(props.text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <IconButton
      aria-label="Copy data folder path"
      title="Copy path"
      className="-mr-2 size-7 shrink-0"
      onClick={copy}
    >
      {copied ? <Check className="size-4 text-success" /> : <Copy className="size-4" />}
    </IconButton>
  );
}

function ExternalAnchor(props: { readonly href: string; readonly children: ReactNode }) {
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-1 text-accent hover:underline"
    >
      {props.children}
      <ExternalLink className="size-3.5" />
    </a>
  );
}

export interface AboutInfo {
  readonly version: string;
  readonly dataDir?: string;
}

export function AboutContent(props: {
  readonly info: AboutInfo | null;
  readonly paired?: boolean;
}) {
  const pending = <span className="text-muted">…</span>;
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3">
        <img src="/icon.svg" alt="" className="size-10" />
        <div>
          <div className="font-semibold tracking-tight">Kinglet</div>
          <div className="text-sm text-muted">An AI-native email client</div>
        </div>
      </div>
      <dl className="divide-y divide-border rounded-lg border border-border bg-surface-raised">
        <Row label="Version">
          {props.info === null ? (
            pending
          ) : (
            <span className="tabular-nums">{props.info.version}</span>
          )}
        </Row>
        {props.paired === true ? null : (
          <Row label="Data folder">
            {props.info?.dataDir === undefined ? (
              pending
            ) : (
              <>
                <code className="min-w-0 truncate font-mono text-xs" title={props.info.dataDir}>
                  {props.info.dataDir}
                </code>
                <CopyButton text={props.info.dataDir} />
              </>
            )}
          </Row>
        )}
        <Row label="Source code">
          <ExternalAnchor href={repositoryUrl}>GitHub</ExternalAnchor>
        </Row>
        <Row label="License">
          <ExternalAnchor href={licenseUrl}>MIT</ExternalAnchor>
        </Row>
      </dl>
    </div>
  );
}

function HostAbout() {
  const info = AsyncResult.getOrElse(useAtomValue(serverInfoAtom), () => null);
  return <AboutContent info={info} />;
}

function DeviceAbout() {
  const environment = useAtomValue(environmentAtom);
  return (
    <AboutContent
      info={environment === null ? null : { version: environment.description.version }}
      paired
    />
  );
}

export function AboutSection() {
  return useDeviceSession() === null ? <HostAbout /> : <DeviceAbout />;
}
