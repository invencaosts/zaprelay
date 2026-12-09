interface ScopedAuth {
  scope: string[];
}

export function authorizeMcpAccess<T>(
  auth: ScopedAuth,
  isOwner: boolean,
  allowed: () => T,
  missingScope: (auth: ScopedAuth, scopes: string[]) => Response,
): T | Response {
  const required = ["send_message"];
  if (!required.every((scope) => auth.scope.includes(scope))) return missingScope(auth, required);
  if (!isOwner) return new Response("Forbidden", { status: 403 });
  return allowed();
}
