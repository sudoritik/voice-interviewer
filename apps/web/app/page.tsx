import Link from "next/link";
import { INTERVIEW_TOPICS, type InterviewTopic } from "@voice-interviewer/shared";
import { auth } from "@/auth";

const TOPIC_LABELS: Record<InterviewTopic, string> = {
  javascript: "JavaScript",
  react: "React",
  nodejs: "Node.js",
};

const FEATURES = [
  {
    title: "Real spoken interviews",
    description:
      "Answer out loud, just like a real interview. The AI listens, interrupts naturally when you talk over it, and keeps the conversation flowing.",
  },
  {
    title: "Adaptive follow-ups",
    description:
      "Questions build on your previous answers — probing your reasoning, filling gaps, and going deeper where you are strong.",
  },
  {
    title: "Instant feedback",
    description:
      "When you finish, you get an overall score with specific strengths, weaknesses, and recommendations to practice next.",
  },
];

const STEPS = [
  {
    title: "Sign in and connect",
    description:
      "Create your account with Google, pick JavaScript, React, or Node.js, and start the session from your browser.",
  },
  {
    title: "Answer out loud",
    description:
      "The interviewer greets you, asks one question at a time, and follows up on what you say. Just talk — no typing.",
  },
  {
    title: "Review your feedback",
    description:
      "Say when you want to stop. The interviewer says goodbye, your answers are evaluated, and your report appears immediately.",
  },
];

export default async function HomePage() {
  const session = await auth();
  const primaryHref = session ? "/interview" : "/signin";
  const primaryLabel = session ? "Continue to interview" : "Start practicing";

  return (
    <main>
      <section className="mx-auto max-w-6xl px-4 pt-24 pb-20 text-center sm:px-6">
        <p className="text-sm font-medium tracking-wide text-zinc-400 uppercase">
          Spoken technical interview practice
        </p>
        <h1 className="mx-auto mt-4 max-w-3xl text-4xl font-semibold tracking-tight text-zinc-50 sm:text-5xl">
          Practice interviews out loud, with an AI interviewer
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-zinc-400">
          Voice Interviewer runs realistic spoken technical interviews in
          JavaScript, React, and Node.js — adaptive follow-ups, natural
          interruptions, and instant structured feedback when you finish.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Link
            href={primaryHref}
            className="cursor-pointer rounded-md bg-white px-5 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-zinc-200 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none"
          >
            {primaryLabel}
          </Link>
          <a
            href="#how-it-works"
            className="cursor-pointer rounded-md border border-zinc-700 bg-transparent px-5 py-2.5 text-sm font-medium text-zinc-100 transition hover:border-zinc-500 hover:text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-black focus-visible:outline-none"
          >
            How it works
          </a>
        </div>
        <p className="mt-6 text-sm text-zinc-400">
          Topics: {INTERVIEW_TOPICS.map((topic) => TOPIC_LABELS[topic]).join(" · ")}
        </p>
      </section>

      <section className="border-t border-zinc-800">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-16 sm:px-6 md:grid-cols-3">
          {FEATURES.map((feature) => (
            <div key={feature.title}>
              <h2 className="text-base font-semibold text-zinc-100">{feature.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                {feature.description}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="border-t border-zinc-800">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="text-2xl font-semibold tracking-tight text-zinc-50">
            How it works
          </h2>
          <div className="mt-8 grid gap-8 md:grid-cols-3">
            {STEPS.map((step, index) => (
              <div key={step.title}>
                <p className="text-sm font-semibold text-zinc-400">
                  {String(index + 1).padStart(2, "0")}
                </p>
                <h3 className="mt-2 text-base font-semibold text-zinc-100">
                  {step.title}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-zinc-400">
                  {step.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-zinc-800">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-8 text-sm text-zinc-400 sm:px-6">
          <p>Voice Interviewer — spoken technical interview practice</p>
          <Link href={primaryHref} className="cursor-pointer font-medium text-zinc-400 transition hover:text-zinc-50">
            {primaryLabel}
          </Link>
        </div>
      </footer>
    </main>
  );
}
