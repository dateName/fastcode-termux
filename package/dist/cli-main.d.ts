export declare function displayWidth(text: string): number;
export declare function renderedRows(lines: string[], columns: number): number;
export declare function chooseSession(sessions: any[], io?: {
    stdin?: any;
    stdout?: any;
}): Promise<string | undefined>;
export declare function parseCli(): Promise<any>;
export declare function compareVersions(a: any, b: any): 0 | 1 | -1;
