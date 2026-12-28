import { execFileSync, spawnSync } from "node:child_process";

const repo = process.env.GITHUB_REPOSITORY;
const bots = new Set(["vahor-renovate[bot]", "renovate[bot]"]);

function api(path, body) {
	const args = ["api", `repos/${repo}/${path}`];
	if (body) args.push("--method", "PATCH", "--input", "-");
	return JSON.parse(execFileSync("gh", args, { input: JSON.stringify(body) }));
}

function onMain(sha) {
	return (
		spawnSync("git", ["merge-base", "--is-ancestor", sha, "origin/main"])
			.status === 0
	);
}

// A dashboard retry discards branch edits. Only accept one signed bot update
// followed by exact, conflict-free merges from the history of main.
function safeToRetry(pr) {
	const [update, ...merges] = api(`pulls/${pr.number}/commits`);
	if (
		update?.author?.login !== pr.user.login ||
		update.committer?.login !== "web-flow" ||
		!update.commit.verification.verified ||
		update.parents.length !== 1 ||
		!onMain(update.parents[0].sha)
	)
		return false;

	let head = update.sha;
	for (const merge of merges) {
		const [first, second] = merge.parents;
		if (merge.parents.length !== 2 || first.sha !== head || !onMain(second.sha))
			return false;
		const tree = spawnSync(
			"git",
			["merge-tree", "--write-tree", head, second.sha],
			{ encoding: "utf8" },
		);
		if (tree.status !== 0 || tree.stdout.trim() !== merge.commit.tree.sha)
			return false;
		head = merge.sha;
	}
	return head === pr.head.sha;
}

const dashboard = api(
	"issues?creator=vahor-renovate%5Bbot%5D&per_page=100",
).find(
	(issue) => !issue.pull_request && issue.title === "Dependency Dashboard",
);
const blocked = dashboard?.body
	?.split("## PR Edited (Blocked)")[1]
	?.split("\n## ")[0];
if (!blocked) process.exit(0);

const openPRs = () =>
	api("pulls?base=main&per_page=100").filter(
		(pr) =>
			pr.head.repo?.full_name === repo &&
			bots.has(pr.user.login) &&
			!pr.draft &&
			!pr.labels.some((label) => label.name === "stop-updating"),
	);
const candidates = [];
for (const pr of openPRs()) {
	const { ref } = pr.head;
	const box = `[ ] <!-- rebase-branch=${ref} -->`;
	if (!ref.startsWith("renovate/") || !blocked.includes(box)) continue;
	if (!safeToRetry(pr)) {
		console.log(`Skipping #${pr.number} with unverified changes`);
		continue;
	}
	console.log(`Eligible for a Renovate rebase: #${pr.number}`);
	candidates.push({ number: pr.number, ref, sha: pr.head.sha, box });
}

if (candidates.length && process.argv.includes("--apply")) {
	// Recheck the PR heads and opt-outs before requesting destructive retries.
	const current = openPRs();
	let updated = blocked;
	for (const { number, ref, sha, box } of candidates) {
		if (
			current.some(
				(pr) =>
					pr.number === number && pr.head.ref === ref && pr.head.sha === sha,
			)
		)
			updated = updated.replace(box, () => box.replace("[ ]", "[x]"));
	}
	if (updated === blocked) process.exit(0);

	const path = `issues/${dashboard.number}`;
	if (api(path).body !== dashboard.body)
		throw new Error("Dashboard changed during the scan");
	api(path, { body: dashboard.body.replace(blocked, () => updated) });
}
