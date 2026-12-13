import { Switch as BaseSwitch } from "@base-ui/react/switch";

export function Switch(props: {
  readonly id?: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly "aria-labelledby"?: string;
  readonly "aria-describedby"?: string;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <BaseSwitch.Root
      id={props.id}
      checked={props.checked}
      disabled={props.disabled}
      aria-labelledby={props["aria-labelledby"]}
      aria-describedby={props["aria-describedby"]}
      onCheckedChange={(checked) => props.onCheckedChange(checked)}
      className="relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-border transition-colors data-[checked]:bg-accent data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50"
    >
      <BaseSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[checked]:translate-x-[1.125rem]" />
    </BaseSwitch.Root>
  );
}
