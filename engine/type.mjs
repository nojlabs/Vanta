// The few words the tools use to describe their inputs, written as plain JSON Schema.
const OPTIONAL = Symbol("optional");
const plain = (type) => (o = {}) => ({ type, ...o });
export const Type = {
  String: plain("string"), Number: plain("number"), Integer: plain("integer"), Boolean: plain("boolean"),
  Literal: (value, o = {}) => ({ type: typeof value, const: value, ...o }), Union: (anyOf, o = {}) => anyOf.every((x) => typeof x.const === "string") ? { type: "string", enum: anyOf.map((x) => x.const), ...o } : { anyOf, ...o },
  Array: (items, o = {}) => ({ type: "array", items, ...o }), Optional: (s) => ({ ...s, [OPTIONAL]: true }),
  Object: (properties, o = {}) => ({ type: "object", properties, required: Object.keys(properties).filter((k) => !properties[k][OPTIONAL]), ...o }),
};
/** Checks what the model filled in, and quietly mends small slips like "4" for 4. Throws in plain words. */
export function check(schema, a) {
  if (!a || typeof a !== "object" || Array.isArray(a)) throw new Error("The inputs have to be a JSON object."); const out = {};
  for (const k of schema.required || []) if (a[k] === undefined || a[k] === null) throw new Error(`${k} is missing.`);
  for (const [k, v0] of Object.entries(a)) {
    const s = schema.properties?.[k]; if (!s || v0 === null || v0 === undefined) continue; let v = v0;
    if ((s.type === "number" || s.type === "integer") && typeof v === "string" && v.trim() && Number.isFinite(Number(v))) v = Number(v);
    if (s.type === "integer" && typeof v === "number") v = Math.round(v); if (s.type === "boolean" && /^(true|false)$/i.test(v)) v = /true/i.test(v); if (s.type === "string" && typeof v === "number") v = String(v);
    if (s.type === "array" ? !Array.isArray(v) : s.type && typeof v !== (s.type === "integer" ? "number" : s.type)) throw new Error(`${k} has to be ${/^[aio]/.test(s.type) ? "an" : "a"} ${s.type}.`);
    if (s.enum && !s.enum.includes(v)) { if (v === "") continue; throw new Error(`${k} has to be one of: ${s.enum.join(", ")}.`); }
    if (typeof v === "number") { if (s.minimum !== undefined) v = Math.max(v, s.minimum); if (s.maximum !== undefined) v = Math.min(v, s.maximum); } out[k] = v;
  }
  return out;
}
