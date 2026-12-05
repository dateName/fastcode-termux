export declare function ctrlCConfirmDecision(firstAt: number | null, now: number, windowMs: number): {
    quit: boolean;
    firstAt: number | null;
};
export declare const App: ({ initialPrompt, resume, ui, longRun }: {
    initialPrompt: any;
    resume: any;
    ui?: string;
    longRun?: boolean;
}) => import("react").ReactElement<any, string | import("react").JSXElementConstructor<any>>;
