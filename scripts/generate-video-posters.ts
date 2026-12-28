import { $, Glob, Image, write } from "bun";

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

const files = new Glob("**/*.mp4").scanSync({ cwd: "public" });
const posters: Record<string, Awaited<ReturnType<typeof makePoster>>> = {};
for (const file of [...files].sort()) {
	posters[`/${file.replaceAll("\\", "/")}`] = await makePoster(
		`public/${file}`,
	);
}
await write(
	"src/assets/video-posters.json",
	`${JSON.stringify(posters, null, "\t")}\n`,
);
