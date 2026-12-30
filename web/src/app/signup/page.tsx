import type { Metadata } from "next";
import Link from "next/link";
import { SignupForm } from "@/components/SignupForm";
import { AuthShell } from "@/components/ui";

export const metadata: Metadata = { title: "Sign up" };

export default function SignupPage() {
  return (
    <AuthShell
      title="Start your streak"
      subtitle="Make an account, then post your first win today."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/login" className="rounded font-semibold text-accent hover:text-accent-strong">
            Log in
          </Link>
        </>
      }
    >
      <SignupForm />
    </AuthShell>
  );
}
