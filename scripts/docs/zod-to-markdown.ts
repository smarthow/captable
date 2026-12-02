import { z } from "zod";

/**
 * Renders a zod (v3) object schema as a Markdown field table. Deliberately
 * small: it supports the constructs our tool schemas use and throws on
 * anything else so unsupported schemas cannot silently produce wrong docs.
 */

export interface FieldRow {
  path: string;
  type: string;
  required: boolean;
  description: string;
}

function unwrap(schema: z.ZodTypeAny): {
  inner: z.ZodTypeAny;
  optional: boolean;
  nullable: boolean;
  defaultValue?: unknown;
  description?: string;
} {
  let s = schema;
  let optional = false;
  let nullable = false;
  let defaultValue: unknown;
  const description = schema.description;
  for (;;) {
    if (s instanceof z.ZodOptional) {
      optional = true;
      s = s.unwrap();
    } else if (s instanceof z.ZodNullable) {
      nullable = true;
      s = s.unwrap();
    } else if (s instanceof z.ZodDefault) {
      optional = true;
      defaultValue = s._def.defaultValue();
      s = s._def.innerType;
    } else if (s instanceof z.ZodEffects) {
      s = s.innerType();
    } else {
      break;
    }
  }
  return {
    inner: s,
    optional,
    nullable,
    defaultValue,
    description: description ?? s.description,
  };
}

export function typeName(schema: z.ZodTypeAny): string {
  const { inner, nullable } = unwrap(schema);
  let t: string;
  if (inner instanceof z.ZodString) {
    const checks = inner._def.checks.map((c) => c.kind);
    t = checks.includes("datetime") ? "string (ISO 8601 date-time)" : "string";
  } else if (inner instanceof z.ZodNumber) {
    t = inner._def.checks.some((c) => c.kind === "int") ? "integer" : "number";
  } else if (inner instanceof z.ZodBoolean) t = "boolean";
  else if (inner instanceof z.ZodEnum)
    t = (inner.options as string[]).map((o) => `\`"${o}"\``).join(" \\| ");
  else if (inner instanceof z.ZodLiteral)
    t = `\`${JSON.stringify(inner.value)}\``;
  else if (inner instanceof z.ZodArray)
    t = `array of ${typeName(inner.element)}`;
  else if (inner instanceof z.ZodObject) t = "object";
  else if (inner instanceof z.ZodRecord)
    t = `map of string → ${typeName(inner._def.valueType)}`;
  else if (inner instanceof z.ZodUnion)
    t = (inner.options as z.ZodTypeAny[]).map(typeName).join(" \\| ");
  else
    throw new Error(
      `zod-to-markdown: unsupported schema ${inner.constructor.name}`,
    );
  return nullable ? `${t} \\| null` : t;
}

export function fieldRows(schema: z.AnyZodObject, prefix = ""): FieldRow[] {
  const rows: FieldRow[] = [];
  for (const [key, value] of Object.entries(
    schema.shape as Record<string, z.ZodTypeAny>,
  )) {
    const path = prefix ? `${prefix}.${key}` : key;
    const { inner, optional, defaultValue, description } = unwrap(value);
    const desc = [
      description,
      defaultValue !== undefined
        ? `Default: \`${JSON.stringify(defaultValue)}\`.`
        : undefined,
    ]
      .filter(Boolean)
      .join(" ");
    rows.push({
      path,
      type: typeName(value),
      required: !optional,
      description: desc,
    });
    if (inner instanceof z.ZodObject) rows.push(...fieldRows(inner, path));
    if (inner instanceof z.ZodArray) {
      const el = unwrap(inner.element).inner;
      if (el instanceof z.ZodObject) rows.push(...fieldRows(el, `${path}[]`));
    }
  }
  return rows;
}

const esc = (s: string) =>
  s
    .replace(/\|/g, "\\|")
    .replace(/\n/g, " ")
    .replace(/[<>{}]/g, (c) => `\\${c}`);

export function fieldTable(schema: z.AnyZodObject): string {
  const rows = fieldRows(schema);
  if (rows.length === 0) return "_No parameters._\n";
  return `${[
    "| Field | Type | Required | Description |",
    "| --- | --- | --- | --- |",
    ...rows.map(
      (r) =>
        `| \`${r.path}\` | ${r.type} | ${r.required ? "yes" : "no"} | ${esc(
          r.description,
        )} |`,
    ),
  ].join("\n")}\n`;
}
