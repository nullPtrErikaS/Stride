import type { Metadata } from "next";
import { FeedHome } from "@/components/FeedHome";

export const metadata: Metadata = { title: "Feed" };

export default function FeedPage() {
  return <FeedHome />;
}
