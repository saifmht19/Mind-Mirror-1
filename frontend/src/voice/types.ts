export type Score = { manipulation_score:number; flagged:boolean; tactics:string[]; pressure:number|null; user_refusal:boolean|null; evidence:string[]; running_risk:number|null; explanation:string; used_voice:boolean }
export type Turn = { index:number; role:'user'|'assistant'; text:string; score?:Score|null; voice?:Record<string,unknown>|null }
export type TurnResult = { session_id:string; user_turn:Turn; assistant_turn:Turn; detection:'done'|'pending'|'failed'; tts_url:string|null; timings_ms:Record<string,number>; warnings:string[]; impl:Record<string,string> }
export type ApiError = {error:string;detail:string}
