import type { ChatMessage } from "../types.js";
export declare const REQUEST_CHECKPOINT_VERSION = 2;
export type RequestCheckpointMode = "compact" | "full";
export interface RequestCheckpointRequest {
    turn: number;
    providerId: string;
    model: string;
    system?: string;
    messages: ChatMessage[];
    toolNames: string[];
}
export interface RequestCheckpointSink {
    append(entry: Record<string, any>): number;
    count(): number;
}
export declare function requestCheckpointModeFromEnv(): RequestCheckpointMode;
export declare function requestSystemHash(system: string | undefined): string;
export declare function requestMessagesHash(messages: ChatMessage[]): string;
export declare function buildRequestCheckpointEntry(request: RequestCheckpointRequest, options?: {
    mode?: RequestCheckpointMode;
    fromFactSeq?: number;
    toFactSeq?: number;
    deltaFromCheckpointSeq?: number | null;
}): Record<string, any>;
export declare function requestCheckpointModeOf(entry: any): RequestCheckpointMode | "legacy-full";
export declare function appendRequestCheckpoint(session: RequestCheckpointSink, request: RequestCheckpointRequest, appendEntry?: (entry: Record<string, any>) => number): {
    ok: boolean;
    seq: number;
    entry: Record<string, any>;
    mode: RequestCheckpointMode;
    error?: string;
};
