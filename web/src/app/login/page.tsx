import type { Metadata } from "next";
import Link from "next/link";
import { LoginForm } from "@/components/LoginForm";
import { AuthShell } from "@/components/ui";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = await searchParams;
  const notice = params.created === "1" ? "Your account is ready. Log in to continue." : undefined;
  const next = typeof params.next === "string" ? params.next : undefined;
  return (
    <AuthShell
      title="Welcome back"
      subtitle="Log in to see what your friends got done."
      footer={
        <>
          New to Stride?{" "}
          <Link href="/signup" className="rounded font-semibold text-accent hover:text-accent-strong">
            Sign up
          </Link>
        </>
      }
    >
      <LoginForm notice={notice} next={next} />
    </AuthShell>
  );
}
