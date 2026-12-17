import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import { bounded, check, decode } from "./safety.mjs";

const issuer = "https://token.actions.githubusercontent.com";
const audience = "https://lazynext.com/backup/history/v1";
const repo = "lazynextai/Autonomous-AI-Company-OS";
const ref = "refs/heads/main";
const workflow = repo + "/.github/workflows/backup.yml@" + ref;

export function runIdentity(p) {
  check(
    p.repository === repo &&
      p.repository_id === "1378733135" &&
      p.repository_owner_id === "277085948" &&
      p.ref === ref &&
      p.ref_type === "branch" &&
      p.workflow_ref === workflow &&
      p.environment === "sealed-backups" &&
      (!p.job_workflow_ref || p.job_workflow_ref === workflow) &&
      ["workflow_dispatch", "schedule"].includes(p.event_name) &&
      p.runner_environment === "github-hosted" &&
      /^[1-9]\d{0,21}$/.test(p.run_id) &&
      /^[1-9]\d{0,5}$/.test(p.run_attempt),
    "untrusted_workflow",
  );
  return "run-" + p.run_id + "-" + p.run_attempt;
}
export async function authorize(req, transport = fetch) {
  const authorization = req.headers.get("Authorization") ?? "";
  check(authorization.length < 16000, "unauthorized");
  const token = /^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(authorization);
  check(token, "unauthorized");
  const header = decodeProtectedHeader(token[1]);
  check(
    header.alg === "RS256" &&
      typeof header.kid === "string" &&
      header.kid.length > 0 &&
      header.kid.length <= 200 &&
      !header.jku &&
      !header.jwk &&
      !header.x5u,
    "untrusted_key",
  );
  const res = await transport(issuer + "/.well-known/jwks", {
    redirect: "manual",
    signal: AbortSignal.timeout(12000),
  });
  check(res.status === 200, "identity_keys");
  const keys = createLocalJWKSet(JSON.parse(decode(await bounded(res.body, 98304))));
  const verified = await jwtVerify(token[1], keys, {
    issuer,
    audience,
    algorithms: ["RS256"],
    clockTolerance: 8,
    maxTokenAge: 120,
    requiredClaims: [
      "exp",
      "iat",
      "sub",
      "repository_id",
      "repository_owner_id",
      "environment",
      "ref",
      "workflow_ref",
      "event_name",
    ],
  });
  return runIdentity(verified.payload);
}
