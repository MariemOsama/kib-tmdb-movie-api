import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service.js';
import { Movie, MovieSearchOptions } from '../movies/movie.types.js';
import {
  buildMovieQueryParams,
  MOVIE_QUERY_FILTER_SQL,
  MOVIE_QUERY_RELEVANCE_ORDER_SQL,
} from '../movies/movie-query.js';
import {
  ensureMovieExists,
  mapMovieCatalogRecordToMovie,
  MovieCatalogRecord,
} from '../movies/movie-record.js';
import { UserMovieListType } from './user-movie-list.types.js';

@Injectable()
export class UserMovieListsRepository {
  constructor(private readonly database: DatabaseService) {}

  async list(
    userId: number,
    listType: UserMovieListType,
    options: MovieSearchOptions,
  ): Promise<Movie[]> {
    const tableName = getListTableName(listType);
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
      FROM ${tableName} uml
      INNER JOIN movies m ON m.id = uml.movie_id
      LEFT JOIN movie_genres mg ON mg.movie_id = m.id
      LEFT JOIN genres g ON g.id = mg.genre_id
      WHERE uml.user_id = $1
      ${MOVIE_QUERY_FILTER_SQL}
      GROUP BY m.id, uml.created_at
      ORDER BY
        ${MOVIE_QUERY_RELEVANCE_ORDER_SQL},
        uml.created_at DESC,
        m.title ASC
      LIMIT $3
      OFFSET $4
    `,
      buildMovieQueryParams(userId, options),
    );

    return result.rows.map(mapMovieCatalogRecordToMovie);
  }

  async add(
    userId: number,
    movieId: number,
    listType: UserMovieListType,
  ): Promise<boolean> {
    await this.ensureMovieExists(movieId);
    const tableName = getListTableName(listType);
    const result = await this.database.query(
      `
        INSERT INTO ${tableName} (user_id, movie_id)
        VALUES ($1, $2)
        ON CONFLICT DO NOTHING
      `,
      [userId, movieId],
    );

    return result.rowCount === 1;
  }

  async remove(
    userId: number,
    movieId: number,
    listType: UserMovieListType,
  ): Promise<boolean> {
    const tableName = getListTableName(listType);
    const result = await this.database.query(
      `
        DELETE FROM ${tableName}
        WHERE user_id = $1 AND movie_id = $2
      `,
      [userId, movieId],
    );

    return result.rowCount === 1;
  }

  private ensureMovieExists(movieId: number): Promise<void> {
    return ensureMovieExists(this.database, movieId);
  }
}

const LIST_TABLE_NAMES: Record<
  UserMovieListType,
  'user_watchlist' | 'user_favorites'
> = {
  watchlist: 'user_watchlist',
  favorites: 'user_favorites',
};

function getListTableName(
  listType: UserMovieListType,
): 'user_watchlist' | 'user_favorites' {
  const table = LIST_TABLE_NAMES[listType];
  if (!table) {
    throw new Error(`Unknown list type: ${String(listType)}`);
  }
  return table;
}
