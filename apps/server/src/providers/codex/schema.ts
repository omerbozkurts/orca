type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * OpenAI'nin katı şema kuralı: her alan zorunlu, fazladan alan yasak. İsteğe bağlı alan `null` olabilen
 * zorunlu alana çevrilir, gelen `null` değerler `dropNulls` ile geri atılır.
 */
export function strictSchema(schema: Json): Json {
  const out: Json = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === '$schema' || key === 'default' || key === 'propertyNames') continue;
    if ((key === 'anyOf' || key === 'oneOf' || key === 'allOf') && Array.isArray(value)) out[key === 'oneOf' ? 'anyOf' : key] = value.map((v) => strictSchema(v as Json));
    else if (key === 'items' && isObject(value)) out.items = strictSchema(value);
    else if ((key === '$defs' || key === 'definitions') && isObject(value)) out[key] = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, strictSchema(v as Json)]));
    else if (key !== 'properties' && key !== 'required' && key !== 'additionalProperties') out[key] = value;
  }
  if (isObject(schema.properties)) {
    const required = new Set(Array.isArray(schema.required) ? schema.required as string[] : []);
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([k, v]) => {
      const inner = strictSchema(v as Json);
      return [k, required.has(k) ? inner : { anyOf: [inner, { type: 'null' }] }];
    }));
    out.required = Object.keys(schema.properties);
    out.additionalProperties = false;
  }
  return out;
}

export function dropNulls(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(dropNulls);
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== null).map(([k, v]) => [k, dropNulls(v)]));
}

/** Şemalı turda model ara mesajlarını da JSON yazar: yalnızca özeti gösterilir. */
export function commentary(text: string): string | null {
  if (!text.trimStart().startsWith('{')) return text;
  try {
    const { summary } = JSON.parse(text) as { summary?: unknown };
    return typeof summary === 'string' && summary.trim() ? summary : null;
  } catch {
    return null;
  }
}
