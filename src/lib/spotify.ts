import { z } from "zod";
import { env } from "@/env";
import { kv } from "@/lib/redis";

const cacheKey = (key: string) => `spotify:${key}`;
const cacheKeyAccessToken = cacheKey("accessToken");
const cacheKeyRefreshToken = cacheKey("refreshToken");

const getCachedAccessToken = async () => {
	const cachedToken = await kv?.get<string>(cacheKeyAccessToken);
	if (cachedToken) {
		return cachedToken;
	}
	return null;
};

async function getSpotifyAccessToken(refresh = false) {
	if (!kv || !env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) {
		throw new Error("Spotify integration is not configured");
	}
	const cachedToken = await getCachedAccessToken();
	if (cachedToken && !refresh) {
		return cachedToken;
	}

	const refreshToken = await kv.get<string>(cacheKeyRefreshToken);
	if (!refreshToken) {
		console.error("Spotify refresh token not found");
		throw new Error("Spotify refresh token not found");
	}

	const response = await fetch("https://accounts.spotify.com/api/token", {
		method: "POST",
		signal: AbortSignal.timeout(10000),
		headers: {
			"Content-Type": "application/x-www-form-urlencoded",
		},
		body: new URLSearchParams({
			grant_type: "refresh_token",
			client_id: env.SPOTIFY_CLIENT_ID,
			client_secret: env.SPOTIFY_CLIENT_SECRET,
			refresh_token: refreshToken,
		}),
	});

	if (!response.ok) {
		console.error(
			"Failed to refresh Spotify access token",
			await response.text(),
		);
		throw new Error("Failed to refresh Spotify access token");
	}

	const data = z
		.object({
			access_token: z.string(),
			expires_in: z.number(),
			refresh_token: z.string().optional(),
		})
		.parse(await response.json());
	const { access_token, expires_in, refresh_token: newRefreshToken } = data;
	await kv.set(cacheKeyAccessToken, access_token, { ex: expires_in });
	if (newRefreshToken) {
		await kv.set(cacheKeyRefreshToken, newRefreshToken);
		console.log("Spotify refresh token updated");
	}

	console.log("Spotify access token refreshed");

	return access_token;
}

// The card renders at 64 CSS pixels. Prefer an exact match or the next larger cover.
function coverUrl(images: { url: string; width?: number | null }[]) {
	const sized = images
		.filter((image) => image.width)
		.sort((a, b) => a.width! - b.width!);
	return (
		(sized.find((image) => image.width! >= 64) ?? sized.at(-1) ?? images[0])
			?.url ?? "/icons/spotify.png"
	);
}

const apiSchema = z.object({
	items: z.array(
		z.object({
			name: z.string(),
			external_urls: z.object({ spotify: z.url() }),
			artists: z.array(z.object({ name: z.string() })),
			album: z.object({
				name: z.string(),
				images: z.array(
					z.object({ url: z.url(), width: z.number().nullish() }),
				),
			}),
		}),
	),
});

async function fetchTopTrack() {
	try {
		const request = async (refresh = false) =>
			fetch(
				"https://api.spotify.com/v1/me/top/tracks?time_range=short_term&limit=1&offset=0",
				{
					headers: {
						Authorization: `Bearer ${await getSpotifyAccessToken(refresh)}`,
					},
					signal: AbortSignal.timeout(10000),
				},
			);
		let response = await request();
		if (response.status === 401) response = await request(true);
		if (!response.ok) throw new Error(`Spotify returned ${response.status}`);
		const track = apiSchema.parse(await response.json()).items[0];
		return track
			? {
					name: track.name,
					artists: track.artists.map((artist) => artist.name).join(", "),
					album: track.album.name,
					image: coverUrl(track.album.images),
					url: `${track.external_urls.spotify}?ref=vahor.fr`,
				}
			: null;
	} catch (error) {
		console.error(
			"Spotify top track unavailable:",
			error instanceof Error ? error.message : "Unknown error",
		);
		return null;
	}
}

type Track = NonNullable<Awaited<ReturnType<typeof fetchTopTrack>>>;
type CachedTrack = { track: Track; updatedAt: number };
const trackKey = cacheKey("topTrack:v1");
const freshFor = 30 * 60 * 1000;
const keepFor = 24 * 60 * 60;
let current: CachedTrack | undefined;
let refreshing: Promise<Track | null> | undefined;
let retryAt = 0;

async function refreshTrack() {
	const track = await fetchTopTrack();
	if (!track) {
		retryAt = Date.now() + 60_000;
		return null;
	}
	current = { track, updatedAt: Date.now() };
	try {
		await kv?.set(trackKey, current, { ex: keepFor });
	} catch {
		console.warn("Could not persist the Spotify track");
	}
	return track;
}

export async function getSpotifyTopTrack() {
	if (!kv || !env.SPOTIFY_CLIENT_ID || !env.SPOTIFY_CLIENT_SECRET) return null;
	if (!current) {
		try {
			const cached = await kv.get<CachedTrack>(trackKey);
			if (cached) current = cached;
		} catch {
			console.warn("Could not read the Spotify track");
		}
	}
	const now = Date.now();
	if (current && now - current.updatedAt >= keepFor * 1000) current = undefined;
	if (current && now - current.updatedAt < freshFor) return current.track;
	if (now < retryAt) return current?.track ?? null;
	refreshing ??= refreshTrack().finally(() => {
		refreshing = undefined;
	});
	return current?.track ?? refreshing;
}
