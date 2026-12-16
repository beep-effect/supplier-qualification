import type { CatalogScope } from "./catalog.ts";
import { Host } from "./host.ts";
import { prepareExample,sampleCatalog } from "./sample.ts";

export async function exampleHost(now=()=>new Date().toISOString(), catalog?:{scope:CatalogScope;confirmed:unknown}) {
  const sample=sampleCatalog(now());
  const h=new Host(":memory:",now,catalog??{scope:sample,confirmed:sample});
  try {
    await prepareExample(h);
    return h;
  } catch(error) {
    h.close();
    throw error;
  }
}
