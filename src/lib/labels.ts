const labels = new Map([
	["all", "Tous"],
	["tutorial", "Tutoriel"],
	["project", "Projet"],
]);

export const tagLabel = (tag: string) => labels.get(tag) ?? tag;
