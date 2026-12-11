interface HeadlessOptions {
    prompt: string;
    ui: "json" | "plain";
    resume?: string;
    longRun?: boolean;
}
export declare function exitCodeForStopReason(reason: string): number;
export declare function runHeadless(options: HeadlessOptions): Promise<void>;
export {};
