import { redirect } from "next/navigation";
import { auth } from "@/auth";
import LiveKitRoom from "@/components/LiveKitRoom";

export default async function InterviewPage() {
  const session = await auth();
  if (!session?.user) {
    redirect("/signin?callbackUrl=/interview");
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Interview</h1>
      <p className="mt-2 text-sm text-zinc-400">
        Choose a topic, then connect. You can also let the interviewer ask
        which topic you prefer once you are in.
      </p>
      <div className="mt-6">
        <LiveKitRoom />
      </div>
    </main>
  );
}
