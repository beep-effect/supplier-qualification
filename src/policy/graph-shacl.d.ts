declare module "shacl-engine" {
  import type { DataFactory, Store } from "n3";

  export class Validator {
    constructor(shapes: Store, options: { factory: typeof DataFactory });
    validate(input: { dataset: Store }): Promise<{
      conforms: boolean;
      results: readonly {
        constraintComponent: { value: string };
        message: readonly { value: string }[];
        path?: readonly { predicates: readonly { value: string }[] }[];
      }[];
    }>;
  }
}
