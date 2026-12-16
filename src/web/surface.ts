import type { Desk } from "../contract/desk.ts";
import type { Role } from "../contract/operation.ts";

export type Page = "model" | "orders" | "log" | "knowledge" | "lineage";
export interface Surface {
  desk: Desk;
  selected: string;
  busy: boolean;
  compare: () => void;
  go: (page: Page, request?: string, ref?: string) => void;
  change: (role: Role, page: Page, request?: string) => void;
  run: (work: () => Promise<void>) => Promise<void>;
  reload: () => Promise<void>;
}
