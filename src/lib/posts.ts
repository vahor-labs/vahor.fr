import { type CollectionEntry, getCollection } from "astro:content";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

function toPost(entry: CollectionEntry<"posts">) {
	const filePath = entry.filePath ?? `content/posts/${entry.id}.mdx`;
	const slug = path.basename(filePath, ".mdx");
	const pageType = path.basename(path.dirname(filePath));
	const datePublished = entry.data.datePublished.toISOString();
	const raw = entry.body ?? "";
	return {
		...entry.data,
		entry,
		filePath,
		slug,
		pageType,
		url: `/${pageType}/${slug}`,
		fullTags: [pageType, ...(entry.data.tags ?? []), datePublished.slice(0, 4)],
		datePublished,
		timeToRead: Math.ceil(raw.split(/\s+/).length / 140),
		unfinished: raw.includes("<Wip"),
	};
}

export type Post = ReturnType<typeof toPost>;

export async function getPosts() {
	return (await getCollection("posts")).map(toPost);
}

export function getTags(posts: Post[]) {
	const tags = new Set(posts.flatMap((post) => post.fullTags));
	tags.delete("all");
	return ["all", ...[...tags].sort((a, b) => b.localeCompare(a))];
}

const formatter = new Intl.DateTimeFormat("fr-FR", {
	dateStyle: "long",
	timeZone: "UTC",
});

export const formatPostDate = (value: string) =>
	formatter.format(new Date(value));

// Only article pages display the last commit date. Docker builds omit .git.
export function getModifiedDate({ filePath, datePublished }: Post) {
	if (!existsSync(".git")) return datePublished;
	try {
		const committed = execFileSync(
			"git",
			["log", "-1", "--format=%cI", "--", filePath],
			{ encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
		).trim();
		if (committed) return new Date(committed).toISOString();
	} catch {
		console.warn(`Git modification date unavailable for ${filePath}`);
	}
	return datePublished;
}
