
export const SHARED_PACKAGE_NAME = "@voice-interviewer/shared" as const;


export const AGENT_NAME = "voice-interviewer-agent" as const;

export const INTERVIEW_TOPICS = ["javascript", "react", "nodejs"] as const;

export type InterviewTopic = (typeof INTERVIEW_TOPICS)[number];



export type TranscriptRole = "user" | "assistant";

export interface TranscriptMessage {
  id: string;
  role: TranscriptRole;
  content: string;
  createdAt: number;
  interrupted: boolean;
}

export interface InterviewTranscript {
  interviewId: string;
  roomName: string;
  participantName: string;
  topic: InterviewTopic | null;
  startedAt: number;
  endedAt: number | null;
  messages: TranscriptMessage[];
}

export interface TopicFeedback {
  topic: InterviewTopic;
  feedback: string;
}

export interface EvaluationResult {
  overallScore: number;
  strengths: string[];
  weaknesses: string[];
  recommendations: string[];
  topicFeedback: TopicFeedback[];
}

export type EvaluationStatus = "completed" | "failed";


export interface InterviewReport {
  interviewId: string;
  generatedAt: number;
  evaluationStatus: EvaluationStatus;
  evaluationError?: string;
  evaluation: EvaluationResult | null;
}
