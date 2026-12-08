import type { DesiredAsset } from "@/server/packages/types";
import type { Policy } from "@/server/policy";
import { error, type ValidationResult } from "@/server/validation/types";
import { sameValue } from "@/server/plans/content";

/**
 * What a draft (or any plan item) may change, from asset-types.yaml
 * (`editable`, `managedNames`, `supportsStatus`) and plans.yaml `managed`.
 * Pure; unit-tested. The plan check applies the same rules to every item,
 * whatever made the plan.
 *
 * Managed assets are the ones named in their type's `managedNames`, and
 * assets whose single reference (a memory's store) points to a managed one.
 * Tested on a test space (2026-11-13): the service accepts content and metadata
 * writes to them, so plans.yaml `managed` allows both by default; each switch
 * can still turn one off.
 *
 * Status-only assets are the ones whose metadata matches their type's
 * `statusOnly.when` (a skill added from the Skills Catalog has skill_type
 * MANAGED). The service lets only the Active switch change on them, so content
 * and other metadata are locked whatever plans.yaml says.
 *
 * Retired agent types (agent-types.yaml `retired`): the service refuses to
 * create or update a skill, AGENTS.md or memory store whose only agent types
 * are retired, and still lets it be deleted. editViolations refuses the same
 * writes. An asset that is unchanged, or that also names a live agent type,
 * is not flagged.
 */

/** Why a managed asset's content is locked when plans.yaml turns it off (MANAGED_LOCK_REASON on the asset page reads the same). */
export const MANAGED_CONTENT_REASON = "Editing memories in managed stores is turned off in this app's plan rules.";

type RulesPolicy = Pick<Policy, "assetTypes" | "plans" | "agentTypes">;

/** An agent type the service no longer accepts new work for, as the reason names it. */
export interface RetiredAgentType {
  id: string;
  name: string;
  /** YYYY-MM-DD, when the policy says */
  retiredOn: string | null;
}

/** Where a type keeps its agent types, and which of them are retired. */
export interface AgentTypeRules {
  /** Metadata keys of the type that hold agent types (properties of its metadata schema that use #/$defs/agentType) */
  keys: string[];
  retired: RetiredAgentType[];
  /** "skill", "instruction file": names the asset in the reason */
  noun: string;
}

/** The metadata key of the Active switch (asset-types.yaml `supportsStatus`). */
export const STATUS_KEY = "status";

export interface EditRules {
  /** The type can be edited at all */
  editable: boolean;
  managed: boolean;
  content: boolean;
  /** Metadata other than status */
  metadata: boolean;
  status: boolean;
  /** The type's `statusOnly` rule matched: `reason` says why only the Active switch can change */
  statusOnly: boolean;
  /** For the retired agent type check in editViolations */
  agentTypes: AgentTypeRules;
  /** Plain reason when something is locked */
  reason: string | null;
}

/** Name of the referenced asset with this ID, if known. */
export type NameLookup = (assetType: string, assetId: string) => string | undefined;

export function isManagedAsset(policy: Pick<Policy, "assetTypes">, asset: Pick<DesiredAsset, "assetType" | "metadata" | "refs">, lookupName: NameLookup): boolean {
  const entry = policy.assetTypes.assetTypes[asset.assetType];
  if (!entry) return false;
  const name = asset.metadata.name;
  if (typeof name === "string" && entry.managedNames.includes(name)) return true;
  for (const rule of entry.references) {
    if (rule.many) continue;
    const target = policy.assetTypes.assetTypes[rule.assetType];
    if (!target?.managedNames.length) continue;
    const named = asset.refs?.[rule.ref];
    const id = asset.metadata[rule.key];
    const parentName = typeof named === "string" && named ? named : typeof id === "string" ? lookupName(rule.assetType, id) : undefined;
    if (parentName && target.managedNames.includes(parentName)) return true;
  }
  return false;
}

/**
 * The plain reason an asset can change only its Active switch: the type's
 * `statusOnly.reason` when the asset's metadata matches `statusOnly.when`, else
 * null. Pass the metadata the asset has now (live, or the draft's base), not
 * the edited one, so a draft can't unlock the asset by changing the key the
 * rule reads.
 */
export function statusOnlyReason(policy: Pick<Policy, "assetTypes">, asset: Pick<DesiredAsset, "assetType" | "metadata">): string | null {
  const rule = policy.assetTypes.assetTypes[asset.assetType]?.statusOnly;
  if (!rule) return null;
  const matches = Object.entries(rule.when).every(([key, values]) => {
    const v = asset.metadata[key];
    return typeof v === "string" && values.includes(v);
  });
  return matches ? rule.reason : null;
}

/** The edit rules of one asset: managed and status-only checks included. `asset.metadata` is what the asset has now. */
export function editRulesForAsset(policy: RulesPolicy, asset: Pick<DesiredAsset, "assetType" | "metadata" | "refs">, lookupName: NameLookup): EditRules {
  return editRulesFor(policy, asset.assetType, isManagedAsset(policy, asset, lookupName), statusOnlyReason(policy, asset));
}

const AGENT_TYPE_REF = "#/$defs/agentType";
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Metadata keys whose schema is an agent type or a list of them. Read from the schema so a new type needs no code. */
function agentTypeKeysOf(schema: Record<string, unknown>): string[] {
  const props = schema.properties;
  if (!isRecord(props)) return [];
  const usesAgentType = (p: unknown) => isRecord(p) && (p.$ref === AGENT_TYPE_REF || (isRecord(p.items) && p.items.$ref === AGENT_TYPE_REF));
  return Object.entries(props)
    .filter(([, p]) => usesAgentType(p))
    .map(([key]) => key);
}

function agentTypeRulesFor(policy: Pick<Policy, "assetTypes" | "agentTypes">, assetType: string): AgentTypeRules {
  const entry = policy.assetTypes.assetTypes[assetType];
  if (!entry) return { keys: [], retired: [], noun: assetType };
  return {
    keys: agentTypeKeysOf(entry.metadataSchema),
    retired: policy.agentTypes.agentTypes.filter((a) => a.retired).map((a) => ({ id: a.id, name: a.shortLabel ?? a.label, retiredOn: a.retiredOn ?? null })),
    noun: entry.noun?.one ?? entry.label.toLowerCase(),
  };
}

/** `statusOnly`: the reason from statusOnlyReason, or null when the asset's metadata doesn't match the type's rule. */
export function editRulesFor(policy: RulesPolicy, assetType: string, managed: boolean, statusOnly: string | null = null): EditRules {
  const entry = policy.assetTypes.assetTypes[assetType];
  const none = { managed, statusOnly: false, agentTypes: agentTypeRulesFor(policy, assetType), content: false, metadata: false, status: false };
  if (!entry) return { ...none, editable: false, reason: `Asset type ${assetType} has no entry in asset-types.yaml.` };
  if (!entry.editable) return { ...none, editable: false, reason: `${entry.label} assets can't be edited in this app.` };
  const m = policy.plans.managed;
  if (statusOnly !== null) {
    // The service allows only the switch; plans.yaml can still turn it off for a managed asset.
    const status = entry.supportsStatus && (!managed || m.allowStatusSwitch);
    return { ...none, editable: status, statusOnly: true, status, reason: statusOnly };
  }
  if (!managed) return { ...none, editable: true, content: true, metadata: true, status: entry.supportsStatus, reason: null };
  const status = entry.supportsStatus && m.allowStatusSwitch;
  const locked = !m.allowContentEdit || !m.allowMetadataEdit;
  return {
    ...none,
    editable: status || m.allowContentEdit || m.allowMetadataEdit,
    content: m.allowContentEdit,
    metadata: m.allowMetadataEdit,
    status,
    reason: locked
      ? status
        ? `${MANAGED_CONTENT_REASON} You can still switch them on or off.`
        : "Ops Agent manages this asset, so it can't be changed in this app."
      : null,
  };
}

export interface EditState {
  metadata: Record<string, unknown>;
  contentHash: string;
}

/**
 * Changes from `before` to `after` that the rules don't allow. `before` is
 * null for a new asset.
 */
export function editViolations(rules: EditRules, before: EditState | null, after: EditState, assetKey: string): ValidationResult[] {
  const out: ValidationResult[] = [];
  if (!rules.editable) {
    if (before === null || before.contentHash !== after.contentHash || !sameValue(before.metadata, after.metadata)) {
      out.push(error("edit.not-allowed", rules.reason ?? "This asset can't be changed in this app.", { assetKey }));
    }
    return out;
  }
  // A write the service refuses because every agent type is retired. An unchanged asset is not a write.
  const changed = before === null || before.contentHash !== after.contentHash || !sameValue(before.metadata, after.metadata);
  if (changed) out.push(...retiredAgentTypeViolations(rules.agentTypes, after.metadata, assetKey));
  if (before === null) {
    if (rules.managed) out.push(error("managed.create", "This name belongs to an asset managed by Ops Agent; choose another name.", { assetKey, path: "metadata.name" }));
    return out;
  }
  if (!rules.content && before.contentHash !== after.contentHash) {
    out.push(error("managed.content", rules.reason ?? "The content of this asset can't be changed in this app.", { assetKey }));
  }
  const keys = new Set([...Object.keys(before.metadata), ...Object.keys(after.metadata)]);
  for (const k of [...keys].sort()) {
    if (sameValue(before.metadata[k], after.metadata[k])) continue;
    const allowed = k === STATUS_KEY ? rules.status : rules.metadata;
    if (!allowed) {
      out.push(
        error(k === STATUS_KEY ? "edit.status" : "managed.metadata", k === STATUS_KEY ? "The Active switch doesn't apply to this asset type." : (rules.reason ?? `metadata.${k} can't be changed in this app.`), {
          assetKey,
          path: `metadata.${k}`,
        }),
      );
    }
  }
  return out;
}

/** Agent type IDs the metadata names, across the type's agent type keys. */
function agentTypesIn(keys: readonly string[], metadata: Record<string, unknown>): string[] {
  return keys.flatMap((k) => {
    const v = metadata[k];
    return typeof v === "string" ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  });
}

/**
 * A create or update whose agent types are all retired. The service refuses
 * it with a ValidationException, while a delete still works, so callers pass
 * writes only. An asset that names no agent type is left to the schema, and an
 * asset that names a live agent type as well is not flagged.
 */
function retiredAgentTypeViolations(rules: AgentTypeRules, after: Record<string, unknown>, assetKey: string): ValidationResult[] {
  const named = [...new Set(agentTypesIn(rules.keys, after))];
  if (!named.length) return [];
  const retired = named.map((id) => rules.retired.find((r) => r.id === id));
  if (retired.some((r) => r === undefined)) return [];
  const types = retired as RetiredAgentType[];
  const dates = [...new Set(types.map((r) => r.retiredOn).filter((d): d is string => d !== null))];
  const what = `the ${types.map((r) => r.name).join(", ")} agent type${types.length > 1 ? "s" : ""}`;
  const accepted = dates.length === 1 ? `stopped accepting ${what} on ${dates[0]}` : `no longer accepts ${what}`;
  return [error("edit.retired-agent-type", `The service ${accepted}, so this ${rules.noun} can't be created or changed. You can still delete it.`, { assetKey, path: `metadata.${rules.keys[0]}` })];
}
