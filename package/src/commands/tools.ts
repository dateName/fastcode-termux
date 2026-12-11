import { toolSchemas } from "../agent/tool-schemas.js";

export const toolsCommand = {
    name: "tools",
    description: "Show local coding-agent tools.",
    run() {
        const lines = toolSchemas().map((schema) => {
            const { name, description } = schema.function;
            const summary = description.split(/(?<=\.)\s/)[0] ?? description;
            return `  ${name.padEnd(17)} ${summary}`;
        });
        return {
            message: [
                "FastCode agent tools:",
                "",
                ...lines,
                "",
                "Sandbox: file tools are rooted at the current working directory.",
            ].join("\n"),
        };
    },
};
