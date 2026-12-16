import type { Contract } from "./desk.ts";
import { action, read, type CreateInput, type Decision } from "./operation.ts";

export type Transport = (resource: "contract" | "create", input?: CreateInput) => Promise<unknown>;
export function attempt(
  contract: Contract,
  requestId: string,
  attemptId: string = crypto.randomUUID(),
): CreateInput {
  return read(action.input, {
    requestId,
    attemptId,
    expectedRevision: contract.revision,
    contract: contract.digest,
  });
}

/** A tiny typed client. Retain the entire input for a transport retry. */
export class PurchasingClient {
  constructor(private readonly request: Transport) {}
  async discover(): Promise<Contract> {
    const descriptor = (await this.request("contract")) as Contract;
    if (
      descriptor?.operation?.name !== action.name ||
      descriptor.operation.version !== action.version ||
      !Number.isSafeInteger(descriptor.revision) ||
      !/^[a-f0-9]{64}$/u.test(descriptor.digest)
    ) {
      throw new Error("This SDK cannot use the advertised purchase contract.");
    }
    return descriptor;
  }
  async create(input: CreateInput): Promise<Decision> {
    const cmd = read(action.input, input);
    const receipt = read(action.output, await this.request("create", cmd));
    if (
      receipt.attemptId !== cmd.attemptId ||
      receipt.requestId !== cmd.requestId ||
      receipt.contract !== cmd.contract
    )
      throw new Error("Receipt does not match the submitted intent.");
    return receipt;
  }
}
