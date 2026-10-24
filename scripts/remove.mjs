import { execFileSync } from "node:child_process";
import { mainCheckout, root, samePath } from "./checkout.mjs";

const target = process.argv[2] ?? root;
if (samePath(target, mainCheckout())) {
  console.error("Refusing to remove the main checkout.");
  process.exit(1);
}
execFileSync("git", ["worktree", "remove", "--force", target], { cwd: mainCheckout(), stdio: "inherit" });
console.log(`removed ${target}; stop any dev server you started there by its PID first`);
