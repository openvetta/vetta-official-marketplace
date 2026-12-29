import type { ReactElement } from "react";
import { nameIn } from "../../domain/recipients";

/** A recipient with the real address always in view: names are free text and can claim to be anyone. */
export function AddressText({ recipient }: { recipient: string }): ReactElement {
  const { name, address } = nameIn(recipient);
  return (
    <span className="inline-flex max-w-full flex-wrap items-baseline gap-x-1.5">
      {name ? <span className="text-foreground">{name}</span> : null}
      <span className={`break-all ${name ? "text-muted-foreground" : "text-foreground"}`}>{address}</span>
    </span>
  );
}
