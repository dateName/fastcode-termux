import { toolSchemas } from "./tool-schemas.js";
import type { ToolCall } from "./tools/types.js";

export type ToolArgValidation =
    | { ok: true }
    | { ok: false; output: string; hint?: string };

const schemaByName = new Map(toolSchemas().map((schema) => [schema.function.name, schema]));

export function validateToolArgs(call: ToolCall): ToolArgValidation {
    const schema = schemaByName.get(call.tool);
    if (!schema)
        return invalid(call.tool, "tool has no argument schema; refusing to execute");
    const parameters = schema.function.parameters as {
        properties?: Record<string, any>;
        required?: string[];
    };
    const properties = parameters.properties ?? {};
    const args = Object.fromEntries(Object.entries(call).filter(([key]) => key !== "tool"));
    for (const key of Object.keys(args)) {
        if (!Object.prototype.hasOwnProperty.call(properties, key))
            return invalid(call.tool, `unknown argument "${key}"`, `allowed: ${Object.keys(properties).join(", ") || "(none)"}`);
    }
    for (const key of parameters.required ?? []) {
        if (args[key] === undefined)
            return invalid(call.tool, `missing required argument "${key}"`);
    }
    for (const [key, value] of Object.entries(args)) {
        if (value === undefined)
            continue;
        const problem = validateValue(properties[key], value);
        if (problem)
            return invalid(call.tool, `invalid argument "${key}": ${problem}`);
    }
    return { ok: true };
}

function validateValue(schema: any, value: unknown): string | undefined {
    const type = schema?.type;
    if (!type)
        return undefined;
    if (type === "string") {
        if (typeof value !== "string")
            return `expected string, got ${kindOf(value)}`;
        if (typeof schema.minLength === "number" && value.length < schema.minLength)
            return `expected at least ${schema.minLength} characters`;
        return undefined;
    }
    if (type === "number") {
        if (typeof value !== "number" || !Number.isFinite(value))
            return `expected number, got ${kindOf(value)}`;
        if (typeof schema.minimum === "number" && value < schema.minimum)
            return `expected >= ${schema.minimum}, got ${value}`;
        if (typeof schema.maximum === "number" && value > schema.maximum)
            return `expected <= ${schema.maximum}, got ${value}`;
        return undefined;
    }
    if (type === "boolean") {
        return typeof value === "boolean" ? undefined : `expected boolean, got ${kindOf(value)}`;
    }
    if (type === "array") {
        if (!Array.isArray(value))
            return `expected array, got ${kindOf(value)}`;
        for (let i = 0; i < value.length; i += 1) {
            const problem = validateValue(schema.items, value[i]);
            if (problem)
                return `item ${i}: ${problem}`;
        }
        return undefined;
    }
    if (type === "object") {
        if (value === null || typeof value !== "object" || Array.isArray(value))
            return `expected object, got ${kindOf(value)}`;
        return undefined;
    }
    return undefined;
}

function kindOf(value: unknown): string {
    if (value === null)
        return "null";
    if (Array.isArray(value))
        return "array";
    return typeof value;
}

function invalid(tool: string, reason: string, hint?: string): ToolArgValidation {
    return {
        ok: false,
        output: `invalid arguments for ${tool}: ${reason}`,
        ...(hint ? { hint } : {}),
    };
}
