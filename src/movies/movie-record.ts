import { NotFoundException } from '@nestjs/common';
import type { DatabaseService } from '../database/database.service.js';
import type { Movie } from './movie.types.js';

export interface MovieCatalogRecord {
  id: string;
  title: string;
  original_title: string | null;
  overview: string;
  release_date: string | null;
  poster_path: string | null;
  backdrop_path: string | null;
  original_language: string | null;
  status: string | null;
  runtime_minutes: number | null;
  budget: string | null;
  revenue: string | null;
  tagline: string | null;
  homepage: string | null;
  imdb_id: string | null;
  popularity: string;
  tmdb_rating_average: string;
  tmdb_rating_count: number;
  user_rating_average: string | null;
  user_rating_count: number;
  my_rating: number | null;
  synced_at: string | null;
  genres: string[] | null;
  is_favorite: boolean;
  is_in_watchlist: boolean;
}

export function mapMovieCatalogRecordToMovie(row: MovieCatalogRecord): Movie {
  return {
    id: Number(row.id),
    title: row.title,
    originalTitle: row.original_title,
    overview: row.overview,
    releaseDate: row.release_date,
    posterPath: row.poster_path,
    backdropPath: row.backdrop_path,
    originalLanguage: row.original_language,
    status: row.status,
    runtimeMinutes: row.runtime_minutes,
    budget: row.budget === null ? null : Number(row.budget),
    revenue: row.revenue === null ? null : Number(row.revenue),
    tagline: row.tagline,
    homepage: row.homepage,
    imdbId: row.imdb_id,
    popularity: Number(row.popularity),
    tmdbRatingAverage: Number(row.tmdb_rating_average),
    tmdbRatingCount: row.tmdb_rating_count,
    usersRatingAverage:
      row.user_rating_average === null ? null : Number(row.user_rating_average),
    userRatingCount: row.user_rating_count,
    myRating: row.my_rating,
    syncedAt: row.synced_at,
    genres: row.genres ?? [],
    isFavorite: row.is_favorite,
    isInWatchlist: row.is_in_watchlist,
  };
}

export async function ensureMovieExists(
  database: DatabaseService,
  movieId: number,
): Promise<void> {
  const result = await database.query<{ id: string }>(
    'SELECT id FROM movies WHERE id = $1',
    [movieId],
  );
  if (!result.rows[0]) {
    throw new NotFoundException(`Movie ${movieId} was not found`);
  }
}
