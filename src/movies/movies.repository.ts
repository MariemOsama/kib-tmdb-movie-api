import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import {
  Genre,
  Movie,
  MovieRatingResult,
  MovieSearchOptions,
  SyncMode,
  TmdbMovie,
} from './movie.types.js';
import {
  buildMovieQueryParams,
  MOVIE_QUERY_FILTER_SQL,
  MOVIE_QUERY_RELEVANCE_ORDER_SQL,
} from './movie-query.js';
import {
  ensureMovieExists,
  mapMovieCatalogRecordToMovie,
  MovieCatalogRecord,
} from './movie-record.js';

interface MovieRatingSummaryRecord {
  user_rating_average: string;
  user_rating_count: number;
}

@Injectable()
export class MoviesRepository {
  constructor(private readonly database: DatabaseService) {}

  async list(userId: number, options: MovieSearchOptions): Promise<Movie[]> {
    const result = await this.database.query<MovieCatalogRecord>(
      `
      SELECT
        m.id,
        m.title,
        m.original_title,
        m.overview,
        m.release_date,
        m.poster_path,
        m.backdrop_path,
        m.original_language,
        m.status,
        m.runtime_minutes,
        m.budget,
        m.revenue,
        m.tagline,
        m.homepage,
        m.imdb_id,
        m.popularity,
        m.tmdb_rating_average,
        m.tmdb_rating_count,
        (
          SELECT ROUND(AVG(umr.rating)::numeric, 2)
          FROM user_movie_ratings umr
          WHERE umr.movie_id = m.id
        ) AS user_rating_average,
        (
          SELECT COUNT(*)::int
          FROM user_movie_ratings umr
          WHERE umr.movie_id = m.id
        ) AS user_rating_count,
        (
          SELECT umr.rating
          FROM user_movie_ratings umr
          WHERE umr.user_id = $1 AND umr.movie_id = m.id
        ) AS my_rating,
        m.synced_at,
        COALESCE(array_agg(g.name ORDER BY g.name) FILTER (WHERE g.id IS NOT NULL), '{}') AS genres,
        EXISTS (
          SELECT 1
          FROM user_favorites uf
          WHERE uf.user_id = $1 AND uf.movie_id = m.id
        ) AS is_favorite,
        EXISTS (
          SELECT 1
          FROM user_watchlist uw
          WHERE uw.user_id = $1 AND uw.movie_id = m.id
        ) AS is_in_watchlist
      FROM movies m
      LEFT JOIN movie_genres mg ON mg.movie_id = m.id
      LEFT JOIN genres g ON g.id = mg.genre_id
      WHERE TRUE
      ${MOVIE_QUERY_FILTER_SQL}
      GROUP BY m.id
      ORDER BY
        ${MOVIE_QUERY_RELEVANCE_ORDER_SQL},
        m.popularity DESC,
        m.title ASC
      LIMIT $3
      OFFSET $4
    `,
      buildMovieQueryParams(userId, options),
    );

    return result.rows.map(mapMovieCatalogRecordToMovie);
  }

  async findById(userId: number, movieId: number): Promise<Movie | null> {
    const result = await this.database.query<MovieCatalogRecord>(
      `
      SELECT
        m.id,
        m.title,
        m.original_title,
        m.overview,
        m.release_date,
        m.poster_path,
        m.backdrop_path,
        m.original_language,
        m.status,
        m.runtime_minutes,
        m.budget,
        m.revenue,
        m.tagline,
        m.homepage,
        m.imdb_id,
        m.popularity,
        m.tmdb_rating_average,
        m.tmdb_rating_count,
        (
          SELECT ROUND(AVG(umr.rating)::numeric, 2)
          FROM user_movie_ratings umr
          WHERE umr.movie_id = m.id
        ) AS user_rating_average,
        (
          SELECT COUNT(*)::int
          FROM user_movie_ratings umr
          WHERE umr.movie_id = m.id
        ) AS user_rating_count,
        (
          SELECT umr.rating
          FROM user_movie_ratings umr
          WHERE umr.user_id = $1 AND umr.movie_id = m.id
        ) AS my_rating,
        m.synced_at,
        COALESCE(array_agg(g.name ORDER BY g.name) FILTER (WHERE g.id IS NOT NULL), '{}') AS genres,
        EXISTS (
          SELECT 1
          FROM user_favorites uf
          WHERE uf.user_id = $1 AND uf.movie_id = m.id
        ) AS is_favorite,
        EXISTS (
          SELECT 1
          FROM user_watchlist uw
          WHERE uw.user_id = $1 AND uw.movie_id = m.id
        ) AS is_in_watchlist
      FROM movies m
      LEFT JOIN movie_genres mg ON mg.movie_id = m.id
      LEFT JOIN genres g ON g.id = mg.genre_id
      WHERE m.id = $2
      GROUP BY m.id
    `,
      [userId, movieId],
    );

    const movie = result.rows[0];
    return movie ? mapMovieCatalogRecordToMovie(movie) : null;
  }

  async rate(
    userId: number,
    movieId: number,
    rating: number,
  ): Promise<MovieRatingResult> {
    await this.ensureMovieExists(movieId);
    await this.database.query(
      `
        INSERT INTO user_movie_ratings (user_id, movie_id, rating)
        VALUES ($1, $2, $3)
        ON CONFLICT (user_id, movie_id) DO UPDATE SET
          rating = EXCLUDED.rating,
          updated_at = NOW()
      `,
      [userId, movieId, rating],
    );

    const summary = await this.database.query<MovieRatingSummaryRecord>(
      `
        SELECT
          COALESCE(ROUND(AVG(rating)::numeric, 2), 0) AS user_rating_average,
          COUNT(*)::int AS user_rating_count
        FROM user_movie_ratings
        WHERE movie_id = $1
      `,
      [movieId],
    );
    const row = summary.rows[0];

    return {
      movieId,
      rating,
      usersRatingAverage: row ? Number(row.user_rating_average) : rating,
      userRatingCount: row?.user_rating_count ?? 1,
    };
  }

  async listGenres(): Promise<Genre[]> {
    const result = await this.database.query<Genre>(`
      SELECT id, name
      FROM genres
      ORDER BY name ASC
    `);

    return result.rows;
  }

  async upsertGenres(genres: Genre[]): Promise<number> {
    if (!genres.length) return 0;

    await this.database.query(
      `
        INSERT INTO genres (id, name, synced_at)
        SELECT (g->>'id')::int, g->>'name', NOW()
        FROM jsonb_array_elements($1::jsonb) AS g
        ON CONFLICT (id) DO UPDATE SET
          name = EXCLUDED.name,
          synced_at = EXCLUDED.synced_at,
          updated_at = NOW()
      `,
      [JSON.stringify(genres)],
    );

    return genres.length;
  }

  async getSyncPages(
    source: string,
    pageCount: number,
    mode: SyncMode,
  ): Promise<number[]> {
    await this.database.query(
      `
        INSERT INTO sync_state (source, next_page)
        VALUES ($1, 1)
        ON CONFLICT (source) DO NOTHING
      `,
      [source],
    );

    const result = await this.database.query<{
      next_page: number;
      refresh_next_page: number;
      total_pages: number | null;
      last_start_page: number | null;
      last_page_count: number | null;
    }>(
      `
        SELECT next_page, refresh_next_page, total_pages, last_start_page, last_page_count
        FROM sync_state
        WHERE source = $1
      `,
      [source],
    );
    const state = result.rows[0];
    const totalPages = state.total_pages ?? 500;
    if (mode === 'refresh' && state.total_pages !== null) {
      const syncedPageCount =
        state.next_page === 1 ? totalPages : state.next_page - 1;
      if (syncedPageCount < 1) return [];

      const startPage =
        state.refresh_next_page > syncedPageCount ? 1 : state.refresh_next_page;
      const refreshPageCount = Math.min(pageCount, syncedPageCount);
      return buildPageRange(startPage, refreshPageCount, syncedPageCount);
    }

    return buildPageRange(state.next_page, pageCount, totalPages);
  }

  async completeSync(
    source: string,
    syncedPages: number[],
    totalPages: number,
    mode: SyncMode,
  ): Promise<void> {
    if (!syncedPages.length) return;
    const lastPage = syncedPages[syncedPages.length - 1];

    if (mode === 'refresh') {
      await this.completeRefreshSync(source, syncedPages, totalPages, lastPage);
      return;
    }

    const nextPage = lastPage >= totalPages ? 1 : lastPage + 1;

    await this.database.query(
      `
        INSERT INTO sync_state (
          source,
          next_page,
          total_pages,
          last_start_page,
          last_page_count,
          last_synced_at
        )
        VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (source) DO UPDATE SET
          next_page = EXCLUDED.next_page,
          total_pages = EXCLUDED.total_pages,
          last_start_page = EXCLUDED.last_start_page,
          last_page_count = EXCLUDED.last_page_count,
          last_synced_at = EXCLUDED.last_synced_at,
          updated_at = NOW()
      `,
      [source, nextPage, totalPages, syncedPages[0], syncedPages.length],
    );
  }

  private async completeRefreshSync(
    source: string,
    syncedPages: number[],
    totalPages: number,
    lastPage: number,
  ): Promise<void> {
    const result = await this.database.query<{
      next_page: number;
      total_pages: number | null;
    }>(
      `
        SELECT next_page, total_pages
        FROM sync_state
        WHERE source = $1
      `,
      [source],
    );
    const state = result.rows[0];
    const effectiveTotalPages = state.total_pages ?? totalPages;
    const syncedPageCount =
      state.next_page === 1 ? effectiveTotalPages : state.next_page - 1;
    const refreshNextPage = lastPage >= syncedPageCount ? 1 : lastPage + 1;

    await this.database.query(
      `
        UPDATE sync_state
        SET
          refresh_next_page = $2,
          total_pages = $3,
          last_start_page = $4,
          last_page_count = $5,
          last_synced_at = NOW(),
          updated_at = NOW()
        WHERE source = $1
      `,
      [source, refreshNextPage, totalPages, syncedPages[0], syncedPages.length],
    );
  }

  async upsertMany(movies: TmdbMovie[]): Promise<number> {
    if (!movies.length) return 0;

    await this.database.transaction(async (client) => {
      await client.query(
        `
          INSERT INTO movies (
            id, title, original_title, overview, release_date, poster_path, backdrop_path,
            original_language, status, runtime_minutes, budget, revenue, tagline, homepage,
            imdb_id, popularity, tmdb_rating_average, tmdb_rating_count, synced_at
          )
          SELECT
            (m->>'id')::int,
            m->>'title',
            m->>'original_title',
            m->>'overview',
            (m->>'release_date')::date,
            m->>'poster_path',
            m->>'backdrop_path',
            m->>'original_language',
            m->>'status',
            (m->>'runtime_minutes')::int,
            (m->>'budget')::bigint,
            (m->>'revenue')::bigint,
            m->>'tagline',
            m->>'homepage',
            m->>'imdb_id',
            (m->>'popularity')::numeric,
            (m->>'tmdb_rating_average')::numeric,
            (m->>'tmdb_rating_count')::int,
            NOW()
          FROM jsonb_array_elements($1::jsonb) AS m
          ON CONFLICT (id) DO UPDATE SET
            title = EXCLUDED.title,
            original_title = EXCLUDED.original_title,
            overview = EXCLUDED.overview,
            release_date = EXCLUDED.release_date,
            poster_path = EXCLUDED.poster_path,
            backdrop_path = EXCLUDED.backdrop_path,
            original_language = EXCLUDED.original_language,
            status = COALESCE(EXCLUDED.status, movies.status),
            runtime_minutes = COALESCE(EXCLUDED.runtime_minutes, movies.runtime_minutes),
            budget = COALESCE(EXCLUDED.budget, movies.budget),
            revenue = COALESCE(EXCLUDED.revenue, movies.revenue),
            tagline = COALESCE(EXCLUDED.tagline, movies.tagline),
            homepage = COALESCE(EXCLUDED.homepage, movies.homepage),
            imdb_id = COALESCE(EXCLUDED.imdb_id, movies.imdb_id),
            popularity = EXCLUDED.popularity,
            tmdb_rating_average = EXCLUDED.tmdb_rating_average,
            tmdb_rating_count = EXCLUDED.tmdb_rating_count,
            synced_at = EXCLUDED.synced_at,
            updated_at = NOW()
        `,
        [
          JSON.stringify(
            movies.map((m) => ({
              id: m.id,
              title: m.title,
              original_title: m.originalTitle,
              overview: m.overview,
              release_date: m.releaseDate,
              poster_path: m.posterPath,
              backdrop_path: m.backdropPath,
              original_language: m.originalLanguage,
              status: m.status,
              runtime_minutes: m.runtimeMinutes,
              budget: m.budget,
              revenue: m.revenue,
              tagline: m.tagline,
              homepage: m.homepage,
              imdb_id: m.imdbId,
              popularity: m.popularity,
              tmdb_rating_average: m.tmdbRatingAverage,
              tmdb_rating_count: m.tmdbRatingCount,
            })),
          ),
        ],
      );

      const movieIds = movies.map((m) => m.id);
      await client.query(
        'DELETE FROM movie_genres WHERE movie_id = ANY($1::int[])',
        [movieIds],
      );

      const genrePairs = movies.flatMap((m) =>
        m.genreIds.map((genreId) => ({ movie_id: m.id, genre_id: genreId })),
      );
      if (genrePairs.length) {
        await client.query(
          `
            INSERT INTO movie_genres (movie_id, genre_id)
            SELECT (p->>'movie_id')::int, (p->>'genre_id')::int
            FROM jsonb_array_elements($1::jsonb) AS p
            JOIN genres g ON g.id = (p->>'genre_id')::int
            ON CONFLICT DO NOTHING
          `,
          [JSON.stringify(genrePairs)],
        );
      }
    });

    return movies.length;
  }

  private ensureMovieExists(movieId: number): Promise<void> {
    return ensureMovieExists(this.database, movieId);
  }
}

function buildPageRange(
  startPage: number,
  pageCount: number,
  totalPages: number,
): number[] {
  return Array.from({ length: pageCount }, (_, index) => {
    const page = startPage + index;
    return ((page - 1) % totalPages) + 1;
  });
}
