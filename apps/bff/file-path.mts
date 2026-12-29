import { Problem } from "./native.mts";

export const sensitive =
  /^(?:\.(?:git|ssh|gnupg|aws|azure|kube|codex|docker|config|npmrc|pypirc|netrc|env.*)|auth\.json|credentials.*|id_(?:rsa|dsa|ecdsa|ed25519).*|.*\.(?:pem|key|p12|pfx|jks))$/i;
export function parts(path: string) {
  if (!path) return [];
  const names = path.split("/");
  if (
    names.some(
      (n) =>
        !n ||
        n === "." ||
        n === ".." ||
        sensitive.test(n) ||
        /[\x00-\x1f]/.test(n),
    )
  )
    throw new Problem("filesystem.protected");
  return names;
}

export const template = /^\.env\.(?:example|sample|template|dist)$/i;

// Only the explicit sidebar reader may use these two exceptions. In
// particular, never let them enter withHandle(), Git, attachments or edits.
export function previewPath(path: string, directory = false) {
  const names = path.split("/");
  if (
    names.length > 128 ||
    names.some(
      (n) => !n || n === "." || n === ".." || /[\x00-\x1f\x7f\\]/.test(n),
    )
  )
    throw new Problem("filesystem.invalidPath");
  const localDocs =
    !directory &&
    names[0] === ".git" &&
    names[1] === "local-docs" &&
    names.length >= 3;
  const example = !directory && template.test(names.at(-1)!);
  for (const [i, name] of names.entries()) {
    if (localDocs && i === 0) continue;
    if (example && i === names.length - 1) continue;
    if (name.toLowerCase() === ".git")
      throw new Problem("filesystem.gitMetadata");
    if (
      sensitive.test(name) ||
      /^(?:\.git-credentials|\.bash_history|\.zsh_history|\.kubeconfig|\.password-store|\.mozilla|keyrings)$/i.test(
        name,
      )
    )
      throw new Problem("filesystem.sensitive");
  }
  return { names, localDocs, example };
}
