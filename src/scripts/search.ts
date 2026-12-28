import { tagLabel } from "../lib/labels";
import type { SearchEntry } from "../lib/search";

const modifier = document.querySelector("[data-search-modifier]");
if (modifier && /Mac|iPhone|iPad|iPod/.test(navigator.platform)) {
	modifier.textContent = "⌘";
}

const dialog = document.querySelector<HTMLDialogElement>("#search-dialog")!;
const input = document.querySelector<HTMLInputElement>("#search-query")!;
const results = document.querySelector<HTMLElement>("#search-results")!;
const groupTemplate = dialog.querySelector<HTMLTemplateElement>(
	"#search-group-template",
)!;
const resultTemplate = dialog.querySelector<HTMLTemplateElement>(
	"#search-result-template",
)!;
const statusTemplate = dialog.querySelector<HTMLTemplateElement>(
	"#search-status-template",
)!;

async function loadSearch() {
	const [{ default: Fuse }, response] = await Promise.all([
		import("fuse.js"),
		fetch("/search.json"),
	]);
	if (!response.ok) throw new Error("Search index unavailable");
	const entries = (await response.json()) as SearchEntry[];
	const index = new Fuse(entries, {
		keys: [
			{ name: "title", weight: 0.8 },
			{ name: "description", weight: 0.3 },
			{ name: "fullTags", weight: 0.2 },
			{ name: "raw", weight: 0.3 },
			{ name: "pageType", weight: 0.1 },
		],
		ignoreDiacritics: true,
		includeScore: true,
		useExtendedSearch: true,
		threshold: 0.5,
		findAllMatches: true,
	});
	return { entries, index };
}

let search: Awaited<ReturnType<typeof loadSearch>> | undefined;

function showStatus(message: string, query = "") {
	const status = statusTemplate.content.firstElementChild!.cloneNode(
		true,
	) as HTMLElement;
	status.children[0]!.textContent = message;
	status.children[1]!.textContent = query;
	results.replaceChildren(status);
}

function selectResult(link: HTMLAnchorElement) {
	results
		.querySelector<HTMLElement>('[data-selected="true"]')
		?.removeAttribute("data-selected");
	link.dataset.selected = "true";
}

async function renderResults() {
	if (!search) {
		// The pending load will render the latest query, even if it changes.
		if (results.hasAttribute("aria-busy")) return;
		results.setAttribute("aria-busy", "true");
		showStatus("Chargement…");
		try {
			search = await loadSearch();
		} catch {
			showStatus(
				"La recherche est indisponible. Réessayez ou consultez la page Blog.",
			);
			return;
		} finally {
			results.removeAttribute("aria-busy");
		}
	}
	const { entries, index } = search;
	const query = input.value.trim();
	const matches = query
		? index
				.search(`"${query}" | '"${query}"`)
				.map((result) => ({ ...result.item, score: result.score ?? 1 }))
		: entries.map((entry) => ({ ...entry, score: 1 }));
	matches.sort(
		(a, b) =>
			a.score - b.score ||
			b.datePublished.localeCompare(a.datePublished) ||
			a.title.localeCompare(b.title),
	);
	results.replaceChildren();
	if (!matches.length) {
		showStatus("Aucun résultat pour ", query);
		return;
	}
	const groups = new Map<string, HTMLElement>();
	for (const entry of matches) {
		let group = groups.get(entry.pageType);
		if (!group) {
			group = groupTemplate.content.firstElementChild!.cloneNode(
				true,
			) as HTMLElement;
			group.querySelector("h3")!.textContent = tagLabel(entry.pageType);
			groups.set(entry.pageType, group);
			results.append(group);
		}
		const link = resultTemplate.content.firstElementChild!.cloneNode(
			true,
		) as HTMLAnchorElement;
		link.href = entry.url;
		link.textContent = entry.title;
		group.append(link);
	}
	selectResult(results.querySelector<HTMLAnchorElement>("a")!);
}

function openSearch() {
	if (dialog.open) return;
	dialog.showModal();
	input.focus();
	void renderResults();
}

document.querySelectorAll("[data-search-open]").forEach((button) => {
	button.addEventListener("click", openSearch);
});
input.addEventListener("input", () => {
	void renderResults();
});
dialog.addEventListener("keydown", (event) => {
	if (event.key === "Escape") {
		event.preventDefault();
		dialog.close();
	}
});
dialog
	.querySelector("[data-search-close]")!
	.addEventListener("click", () => dialog.close());
dialog.querySelector("form")?.addEventListener("submit", (event) => {
	event.preventDefault();
	results.querySelector<HTMLAnchorElement>('[data-selected="true"]')?.click();
});
results.addEventListener("pointermove", (event) => {
	const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a");
	if (link) selectResult(link);
});
results.addEventListener("focusin", (event) => {
	if (event.target instanceof HTMLAnchorElement) selectResult(event.target);
});

function isBackdrop(event: MouseEvent) {
	if (event.target !== dialog) return false;
	const box = dialog.getBoundingClientRect();
	return (
		event.clientX < box.left ||
		event.clientX > box.right ||
		event.clientY < box.top ||
		event.clientY > box.bottom
	);
}

let pressedBackdrop = false;
dialog.addEventListener("pointerdown", (event) => {
	pressedBackdrop = isBackdrop(event);
});
dialog.addEventListener("click", (event) => {
	if (pressedBackdrop && isBackdrop(event)) dialog.close();
	pressedBackdrop = false;
});
document.addEventListener("keydown", (event) => {
	if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
		event.preventDefault();
		if (dialog.open) dialog.close();
		else openSearch();
	}
	if (!dialog.open || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
	const links = [...results.querySelectorAll<HTMLAnchorElement>("a")];
	if (!links.length) return;
	event.preventDefault();
	const active = links.findIndex((link) => link.dataset.selected === "true");
	const down = event.key === "ArrowDown";
	const next = down ? active + 1 : (active <= 0 ? links.length : active) - 1;
	const selected = links[next % links.length]!;
	selectResult(selected);
	selected.scrollIntoView({ block: "nearest" });
	selected.focus({ preventScroll: true });
});
