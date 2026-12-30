import type { Metadata } from "next";
import { ProfileView } from "@/components/ProfileView";

type Params = { params: Promise<{ username: string }> };

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { username } = await params;
  return { title: `@${decode(username)}` };
}

export default async function ProfilePage({ params }: Params) {
  const { username } = await params;
  const name = decode(username);
  // Keyed so moving between profiles starts fresh.
  return <ProfileView key={name} username={name} />;
}
