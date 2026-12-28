import { execFileSync } from "node:child_process";
import { globSync, writeFileSync } from "node:fs";
import { sep } from "node:path";
import sharp from "sharp";

async function makePoster(file: string) {
	const frame = execFileSync(
		"ffmpeg",
		[
			"-v",
			"error",
			"-i",
			`public/${file}`,
			"-frames:v",
			"1",
			"-f",
			"image2pipe",
			"-c:v",
			"png",
			"pipe:1",
		],
		{ maxBuffer: 32 * 1024 * 1024 },
	);
	const image = sharp(frame);
	const { width, height } = await image.metadata();
	const preview = await image
		.resize(240, 240, { fit: "inside", withoutEnlargement: true })
		.blur(1.6)
		.webp({ quality: 75 })
		.toBuffer();

	return {
		width,
		height,
		poster: `data:image/webp;base64,${preview.toString("base64")}`,
	};
}

const posters: Record<string, Awaited<ReturnType<typeof makePoster>>> = {};
for (const file of globSync("**/*.mp4", { cwd: "public" }).sort()) {
	posters[`/${file.split(sep).join("/")}`] = await makePoster(file);
}
writeFileSync(
	"src/assets/video-posters.json",
	`${JSON.stringify(posters, null, "\t")}\n`,
);
