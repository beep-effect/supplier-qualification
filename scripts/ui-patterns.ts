/** Browser-only test entry. The app and Worker never import this module. */
import { checkPattern, settle, type Pattern } from "@ui-sdk/core/testing";

declare global {
  interface Window {
    checkDeskPattern: (root: Element, pattern: Pattern) => Promise<void>;
  }
}

window.checkDeskPattern = async (root, pattern) => {
  await settle();
  await checkPattern(root, pattern);
  await settle();
};
