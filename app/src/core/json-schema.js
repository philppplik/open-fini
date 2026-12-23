// A compact JSON Schema validator with messages a model or a person can act on. Pure; used by the agent loop, the
// extension host and the capability registry (capabilities/).

const typeName = (v) => (v === null ? "null" : Array.isArray(v) ? "array" : Number.isInteger(v) ? "integer" : typeof v);

function typeMatches(v, t) {
  switch (t) {
    case "string":
      return typeof v === "string";
    case "number":
      return typeof v === "number" && Number.isFinite(v);
    case "integer":
      return Number.isInteger(v);
    case "boolean":
      return typeof v === "boolean";
    case "null":
      return v === null;
    case "array":
      return Array.isArray(v);
    case "object":
      return v !== null && typeof v === "object" && !Array.isArray(v);
    default:
      return true;
  }
}

const show = (v) => {
  let s;
  try {
    s = JSON.stringify(v);
  } catch {
    s = String(v);
  }
  return s && s.length > 60 ? s.slice(0, 57) + "..." : s;
};

/**
 * Validates a value against a compact subset of JSON Schema: type, enum, const, required, properties,
 * additionalProperties, items, minItems/maxItems, minimum/maximum (+exclusive), minLength/maxLength, pattern,
 * oneOf/anyOf/allOf, nullable. Unknown keywords are ignored.
 * @param {any} value
 * @param {object} schema
 * @param {string} [path]
 * @returns {string[]} human-readable problems (empty when valid)
 */
export function validateSchema(value, schema, path = "input") {
  const errs = [];
  if (!schema || typeof schema !== "object" || schema === true) return errs;
  if (schema.nullable && value === null) return errs;
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => typeMatches(value, t))) {
      errs.push(`${path} must be ${types.join(" or ")} (got ${typeName(value)})`);
      return errs;
    }
  }
  if (schema.enum && !schema.enum.some((e) => JSON.stringify(e) === JSON.stringify(value))) {
    errs.push(`${path} must be one of ${schema.enum.map(show).join(", ")} (got ${show(value)})`);
  }
  if ("const" in schema && JSON.stringify(schema.const) !== JSON.stringify(value)) errs.push(`${path} must equal ${show(schema.const)}`);
  if (typeof value === "number") {
    if (schema.minimum != null && value < schema.minimum) errs.push(`${path} must be >= ${schema.minimum} (got ${value})`);
    if (schema.maximum != null && value > schema.maximum) errs.push(`${path} must be <= ${schema.maximum} (got ${value})`);
    if (schema.exclusiveMinimum != null && typeof schema.exclusiveMinimum === "number" && value <= schema.exclusiveMinimum) errs.push(`${path} must be > ${schema.exclusiveMinimum}`);
    if (schema.exclusiveMaximum != null && typeof schema.exclusiveMaximum === "number" && value >= schema.exclusiveMaximum) errs.push(`${path} must be < ${schema.exclusiveMaximum}`);
    if (schema.multipleOf && value % schema.multipleOf !== 0) errs.push(`${path} must be a multiple of ${schema.multipleOf}`);
  }
  if (typeof value === "string") {
    if (schema.minLength != null && value.length < schema.minLength) errs.push(`${path} must have at least ${schema.minLength} characters`);
    if (schema.maxLength != null && value.length > schema.maxLength) errs.push(`${path} must have at most ${schema.maxLength} characters`);
    if (schema.pattern) {
      try {
        if (!new RegExp(schema.pattern, "u").test(value)) errs.push(`${path} must match pattern ${schema.pattern}`);
      } catch {
        /* ignore bad pattern */
      }
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errs.push(`${path} must have at least ${schema.minItems} items`);
    if (schema.maxItems != null && value.length > schema.maxItems) errs.push(`${path} must have at most ${schema.maxItems} items`);
    if (Array.isArray(schema.items)) schema.items.forEach((s, i) => i < value.length && errs.push(...validateSchema(value[i], s, `${path}[${i}]`)));
    else if (schema.items) value.forEach((v, i) => errs.push(...validateSchema(v, schema.items, `${path}[${i}]`)));
  }
  if (typeMatches(value, "object") && (schema.properties || schema.required || schema.additionalProperties !== undefined)) {
    for (const k of schema.required || []) if (!(k in value) || value[k] === undefined) errs.push(`${path}.${k} is required`);
    const props = schema.properties || {};
    for (const k of Object.keys(value)) {
      if (value[k] === undefined) continue;
      if (k in props) errs.push(...validateSchema(value[k], props[k], `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k} is not an allowed property`);
      else if (schema.additionalProperties && typeof schema.additionalProperties === "object") errs.push(...validateSchema(value[k], schema.additionalProperties, `${path}.${k}`));
    }
  }
  if (Array.isArray(schema.allOf)) for (const s of schema.allOf) errs.push(...validateSchema(value, s, path));
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((s) => validateSchema(value, s, path).length === 0)) errs.push(`${path} does not match any of the allowed shapes (anyOf)`);
  if (Array.isArray(schema.oneOf)) {
    const n = schema.oneOf.filter((s) => validateSchema(value, s, path).length === 0).length;
    if (n !== 1) errs.push(`${path} must match exactly one of the allowed shapes (oneOf), matched ${n}`);
  }
  return errs;
}
