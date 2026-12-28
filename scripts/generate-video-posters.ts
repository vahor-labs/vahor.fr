import { $, file, Glob, Image, SHA256, write } from "bun";

async function makePoster(file: string) {
	const frame =
		await $`ffmpeg -v error -i ${file} -frames:v 1 -c:v png -f image2pipe pipe:1`.arrayBuffer();
	const image = new Image(frame);
	const { width, height } = await image.metadata();
	// A small bilinear preview keeps the interface recognizable when enlarged.
	const poster = await image
		.resize(80, 80, {
			fit: "inside",
			filter: "bilinear",
			withoutEnlargement: true,
		})
		.webp({ quality: 75 })
		.dataurl();

	return { width, height, poster };
}

type Poster = {
	hash: string;
	preview: Awaited<ReturnType<typeof makePoster>>;
};

const manifest = file("src/assets/video-posters.json");
const previous = (await manifest.exists()) ? await manifest.text() : "{}";
const entries = JSON.parse(previous) as Record<string, Poster>;
const cache = new Map(
	Object.values(entries).map(({ hash, preview }) => [hash, preview]),
);
const posters: Record<string, Poster> = {};
const checkOnly = process.argv.includes("--check-cache");
const videos = new Glob("**/*.mp4").scanSync({ cwd: "public" });

for (const video of [...videos].sort()) {
	const url = `/${video.replaceAll("\\", "/")}`;
	const path = `public${url}`;
	const hasher = new SHA256();
	for await (const chunk of file(path).stream()) hasher.update(chunk);
	const hash = hasher.digest("hex");
	let preview = cache.get(hash);
	if (!preview) {
		if (checkOnly) process.exit(1);
		preview = await makePoster(path);
		cache.set(hash, preview);
	}
	posters[url] = { hash, preview };
}

const next = `${JSON.stringify(posters, null, "\t")}\n`;
if (!checkOnly && next !== previous) await write(manifest, next);
