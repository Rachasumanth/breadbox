// SPDX-License-Identifier: AGPL-3.0-only

export const FORBIDDEN_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export type ValidationResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; errors: string[] };

const MAX_ERRORS = 10;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function pushError(errors: string[], msg: string): void {
  if (errors.length < MAX_ERRORS) errors.push(msg);
}

function scanForbiddenKeysDeep(value: unknown, path: string, errors: string[], depth = 0): void {
  if (errors.length >= MAX_ERRORS || depth > 24 || value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanForbiddenKeysDeep(value[i], `${path}[${i}]`, errors, depth + 1);
      if (errors.length >= MAX_ERRORS) return;
    }
    return;
  }
  const ownKeys = Object.getOwnPropertyNames(value);
  for (const key of ownKeys) {
    if (FORBIDDEN_OBJECT_KEYS.has(key)) {
      pushError(errors, `${path} contains forbidden key "${key}"`);
      return;
    }
    const propVal = (value as Record<string, unknown>)[key];
    if (typeof propVal === 'number' && !Number.isFinite(propVal)) {
      pushError(errors, `${path}.${key} must be a finite number`);
      return;
    }
    scanForbiddenKeysDeep(propVal, `${path}.${key}`, errors, depth + 1);
    if (errors.length >= MAX_ERRORS) return;
  }
}

function checkValue(schema: Record<string, unknown>, value: unknown, path: string, errors: string[]): void {
  if (errors.length >= MAX_ERRORS) return;

  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((branch) => {
      if (!isPlainObject(branch)) return false;
      const branchErrors: string[] = [];
      checkValue(branch, value, path, branchErrors);
      return branchErrors.length === 0;
    });
    if (!matched) {
      pushError(errors, `${path} does not match any allowed schema variant`);
    }
    return;
  }

  if (Object.hasOwn(schema, 'const') && value !== schema.const) {
    pushError(errors, `${path} must equal ${JSON.stringify(schema.const)}`);
    return;
  }

  if (Array.isArray(schema.enum)) {
    const allowed = schema.enum.some((entry) => Object.is(entry, value));
    if (!allowed) {
      pushError(errors, `${path} must be one of ${JSON.stringify(schema.enum)}`);
      return;
    }
  }

  const expectedType = schema.type;
  if (typeof expectedType === 'string') {
    switch (expectedType) {
      case 'object': {
        if (!isPlainObject(value)) {
          pushError(errors, `${path} must be an object`);
          return;
        }
        const ownKeys = Object.getOwnPropertyNames(value);
        for (const key of ownKeys) {
          if (FORBIDDEN_OBJECT_KEYS.has(key)) {
            pushError(errors, `${path} contains forbidden key "${key}"`);
            return;
          }
        }
        const properties = isPlainObject(schema.properties) ? schema.properties : {};
        const required = Array.isArray(schema.required) ? schema.required : [];
        for (const reqKey of required) {
          if (typeof reqKey === 'string' && (!Object.hasOwn(value, reqKey) || value[reqKey] === undefined)) {
            pushError(errors, `${path}.${reqKey} is required`);
          }
        }
        if (typeof schema.minProperties === 'number' && ownKeys.length < schema.minProperties) {
          pushError(errors, `${path} must have at least ${schema.minProperties} propert${schema.minProperties === 1 ? 'y' : 'ies'}`);
        }
        if (typeof schema.maxProperties === 'number' && ownKeys.length > schema.maxProperties) {
          pushError(errors, `${path} must have at most ${schema.maxProperties} propert${schema.maxProperties === 1 ? 'y' : 'ies'}`);
        }
        for (const key of ownKeys) {
          const propVal = value[key];
          if (propVal === undefined && !required.includes(key)) continue;
          if (Object.hasOwn(properties, key) && isPlainObject(properties[key])) {
            checkValue(properties[key] as Record<string, unknown>, propVal, `${path}.${key}`, errors);
          } else if (schema.additionalProperties === false) {
            pushError(errors, `${path} has unexpected property "${key}"`);
          } else if (isPlainObject(schema.additionalProperties)) {
            checkValue(schema.additionalProperties as Record<string, unknown>, propVal, `${path}.${key}`, errors);
          } else {
            if (typeof propVal === 'number' && !Number.isFinite(propVal)) {
              pushError(errors, `${path}.${key} must be a finite number`);
            } else {
              scanForbiddenKeysDeep(propVal, `${path}.${key}`, errors);
            }
          }
        }
        return;
      }
      case 'array': {
        if (!Array.isArray(value)) {
          pushError(errors, `${path} must be an array`);
          return;
        }
        if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
          pushError(errors, `${path} must have at least ${schema.minItems} item(s)`);
        }
        if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
          pushError(errors, `${path} must have at most ${schema.maxItems} item(s)`);
        }
        if (isPlainObject(schema.items)) {
          for (let i = 0; i < value.length; i++) {
            checkValue(schema.items as Record<string, unknown>, value[i], `${path}[${i}]`, errors);
            if (errors.length >= MAX_ERRORS) return;
          }
        }
        return;
      }
      case 'string': {
        if (typeof value !== 'string') {
          pushError(errors, `${path} must be a string`);
          return;
        }
        if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
          pushError(errors, `${path} must be at least ${schema.minLength} character(s)`);
        }
        if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
          pushError(errors, `${path} must be at most ${schema.maxLength} character(s)`);
        }
        return;
      }
      case 'number':
      case 'integer': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          pushError(errors, `${path} must be a finite ${expectedType}`);
          return;
        }
        if (expectedType === 'integer' && !Number.isInteger(value)) {
          pushError(errors, `${path} must be an integer`);
          return;
        }
        if (typeof schema.minimum === 'number' && value < schema.minimum) {
          pushError(errors, `${path} must be >= ${schema.minimum}`);
        }
        if (typeof schema.maximum === 'number' && value > schema.maximum) {
          pushError(errors, `${path} must be <= ${schema.maximum}`);
        }
        return;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          pushError(errors, `${path} must be a boolean`);
        }
        return;
      }
      case 'null': {
        if (value !== null) {
          pushError(errors, `${path} must be null`);
        }
        return;
      }
      default:
        break;
    }
  }
}

/**
 * Strictly validate tool arguments against a tool's JSON Schema.
 * Rejects prototype-pollution keys, non-finite numbers, unknown keys when
 * `additionalProperties: false`, missing required fields, and nested mismatches.
 */
export function validateToolArgs(schema: Record<string, unknown>, args: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(args)) {
    return { ok: false, errors: ['$ must be a plain object'] };
  }
  checkValue(schema, args, '$', errors);
  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, value: args };
}
