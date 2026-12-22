export const autocompactCommand = {
    name: "autocompact",
    description: "Toggle automatic context compaction. Usage: /autocompact [on|off|status]",
    run({ args, state, actions }) {
        const enabled = state.compactionEnabled !== false;
        if (args.length === 0) {
            return {
                message: `Automatic compaction: ${enabled ? "on" : "off"}`,
                picker: {
                    title: "Automatic compaction",
                    current: enabled ? "on" : "off",
                    items: [
                        { value: "on", label: "on", hint: "compact automatically near the context threshold" },
                        { value: "off", label: "off", hint: "disable automatic compaction" },
                    ],
                    onSelect: (value) => {
                        const next = value === "on";
                        actions.setCompactionEnabled(next);
                        actions.pushSystemMessage(next ? "Automatic compaction enabled." : "Automatic compaction disabled.");
                    },
                },
            };
        }
        const sub = (args[0] ?? "status").toLowerCase();
        if (sub === "on") {
            actions.setCompactionEnabled(true);
            return { message: "Automatic compaction enabled." };
        }
        if (sub === "off") {
            actions.setCompactionEnabled(false);
            return { message: "Automatic compaction disabled." };
        }
        return {
            message: `Automatic compaction: ${enabled ? "on" : "off"}\n\nUse /autocompact on|off to change it.`,
        };
    },
};
