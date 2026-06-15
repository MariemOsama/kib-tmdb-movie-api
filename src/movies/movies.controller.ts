import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { AuthGuard } from '../auth/auth.guard.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import {
  Genre,
  Movie,
  type MovieFilter,
  MovieRatingResult,
  MovieListResponse,
  type SyncMode,
} from './movie.types.js';
import {
  ApiMovieQueryDocs,
  buildMovieSearchOptionsFromQuery,
} from './movie-query.js';
import { MoviesService } from './movies.service.js';
import { SyncGuard } from './sync.guard.js';
import { RateMovieDto } from './rate-movie.dto.js';

@ApiTags('movies')
@Controller('movies')
export class MoviesController {
  constructor(private readonly moviesService: MoviesService) {}

  @Get()
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'List synced movies',
    description:
      'Returns the movie catalog currently stored in PostgreSQL, ordered by relevance when search is provided, then by TMDB popularity and title. Each movie includes user-specific isFavorite, isInWatchlist, myRating, usersRatingAverage, and userRatingCount fields for the authenticated user. The catalog is populated by the TMDB sync endpoint or the Docker sync job. Requires a bearer token from login/register.',
  })
  @ApiMovieQueryDocs()
  @ApiOkResponse({
    description: 'Movies stored in PostgreSQL.',
    schema: {
      example: {
        data: [
          {
            id: 123,
            title: 'Example Movie',
            originalTitle: 'Example Movie',
            overview: 'Movie overview from TMDB.',
            releaseDate: '2026-06-01',
            posterPath: '/poster.jpg',
            backdropPath: '/backdrop.jpg',
            originalLanguage: 'en',
            status: 'Released',
            runtimeMinutes: 101,
            budget: 1000000,
            revenue: 2500000,
            tagline: 'An example tagline.',
            homepage: 'https://example.com',
            imdbId: 'tt1234567',
            popularity: 50.12,
            tmdbRatingAverage: 7.8,
            tmdbRatingCount: 120,
            usersRatingAverage: 8.25,
            userRatingCount: 4,
            myRating: 9,
            syncedAt: '2026-06-11T12:00:00.000Z',
            genres: ['Action', 'Thriller'],
            isFavorite: true,
            isInWatchlist: false,
          },
        ],
        pagination: {
          limit: 20,
          offset: 0,
          count: 1,
          hasMore: false,
        },
      },
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Bearer token is missing, invalid, or expired.',
  })
  list(
    @CurrentUser() user: AuthenticatedUser,
    @Query('search') search?: string,
    @Query('limit') limit = '20',
    @Query('filter') filter: MovieFilter = 'all',
    @Query('year') year?: string,
    @Query('genreId') genreId?: string,
    @Query('offset') offset = '0',
  ): Promise<MovieListResponse> {
    return this.moviesService.list(
      user.id,
      buildMovieSearchOptionsFromQuery(
        search,
        limit,
        filter,
        year,
        genreId,
        offset,
      ),
    );
  }

  @Get('genres')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'List synced movie genres',
    description:
      'Returns all movie genres that have been synced from TMDB and stored in PostgreSQL. Requires a bearer token from login/register.',
  })
  @ApiOkResponse({
    description: 'Movie genres synced from TMDB.',
    schema: {
      example: [
        { id: 28, name: 'Action' },
        { id: 53, name: 'Thriller' },
      ],
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Bearer token is missing, invalid, or expired.',
  })
  genres(): Promise<Genre[]> {
    return this.moviesService.listGenres();
  }

  @Post('sync')
  @UseGuards(SyncGuard)
  @ApiOperation({
    summary: 'Sync popular movies from TMDB',
    description:
      'Stores TMDB popular movies, genres, and movie-genre links in PostgreSQL. Use mode=next to append the next page window from the sync cursor. Use mode=refresh to re-fetch previously synced pages in bounded batches using a separate refresh cursor, which avoids large refresh requests timing out as the catalog grows.',
  })
  @ApiQuery({
    name: 'pages',
    required: false,
    example: 15,
    description:
      'Number of TMDB pages to process in this batch. The API clamps this value to TMDB_SYNC_MAX_PAGES, which defaults to 15 and has an absolute safety cap of 100.',
  })
  @ApiQuery({
    name: 'mode',
    required: false,
    enum: ['next', 'refresh'],
    example: 'next',
    description:
      'Sync mode. next: sync the next N pages from the ingest cursor and advance it. refresh: re-sync the next N pages from the refresh cursor without moving beyond the already synced range or changing the ingest cursor.',
  })
  @ApiOkResponse({
    description:
      'Sync result with mode, TMDB pages processed, and movie count upserted.',
    schema: {
      example: {
        mode: 'next',
        pages: [1, 2, 3],
        synced: 58,
      },
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Valid internal sync token is required.',
  })
  @ApiHeader({
    name: 'x-internal-sync-token',
    required: true,
    description:
      'Internal token used by the Docker tmdb-sync service. Normal user bearer tokens are not accepted for this endpoint.',
  })
  sync(
    @Query('pages') pages = '1',
    @Query('mode') mode: SyncMode = 'next',
  ): Promise<{ mode: SyncMode; pages: number[]; synced: number }> {
    return this.moviesService.syncPopularMovies(
      Number(pages),
      mode === 'refresh' ? 'refresh' : 'next',
    );
  }

  @Get(':movieId')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Get movie details',
    description:
      "Returns one synced movie by TMDB id. The response includes TMDB metadata, genres, authenticated-user list flags, the current user's own rating when present, and the average/count of all app-user ratings for that movie.",
  })
  @ApiParam({
    name: 'movieId',
    example: 123,
    description: 'TMDB movie id stored in the local movie catalog.',
  })
  @ApiOkResponse({
    description: 'Movie details with user flags and app-user rating summary.',
    schema: {
      example: {
        id: 123,
        title: 'Example Movie',
        originalTitle: 'Example Movie',
        overview: 'Movie overview from TMDB.',
        releaseDate: '2026-06-01',
        posterPath: '/poster.jpg',
        backdropPath: '/backdrop.jpg',
        originalLanguage: 'en',
        status: 'Released',
        runtimeMinutes: 101,
        budget: 1000000,
        revenue: 2500000,
        tagline: 'An example tagline.',
        homepage: 'https://example.com',
        imdbId: 'tt1234567',
        popularity: 50.12,
        tmdbRatingAverage: 7.8,
        tmdbRatingCount: 120,
        usersRatingAverage: 8.25,
        userRatingCount: 4,
        myRating: 9,
        syncedAt: '2026-06-11T12:00:00.000Z',
        genres: ['Action', 'Thriller'],
        isFavorite: true,
        isInWatchlist: false,
      },
    },
  })
  @ApiUnauthorizedResponse({
    description: 'Bearer token is missing, invalid, or expired.',
  })
  @ApiNotFoundResponse({
    description: 'Movie does not exist in the local catalog.',
  })
  details(
    @CurrentUser() user: AuthenticatedUser,
    @Param('movieId', ParseIntPipe) movieId: number,
  ): Promise<Movie> {
    return this.moviesService.details(user.id, movieId);
  }

  @Post(':movieId/rating')
  @ApiBearerAuth('access-token')
  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Rate a movie',
    description:
      "Adds or updates the authenticated user's rating for a synced catalog movie. Ratings are stored separately from TMDB ratings and are aggregated across all app users.",
  })
  @ApiParam({
    name: 'movieId',
    example: 123,
    description: 'TMDB movie id stored in the local movie catalog.',
  })
  @ApiBody({
    description:
      "The authenticated user's rating. Only whole-number ratings from 1 to 10 are accepted.",
    schema: { example: { rating: 9 } },
  })
  @ApiOkResponse({
    description:
      "The user's saved rating and the updated app-user rating summary for the movie.",
    schema: {
      example: {
        movieId: 123,
        rating: 9,
        usersRatingAverage: 8.25,
        userRatingCount: 4,
      },
    },
  })
  @ApiBadRequestResponse({
    description: 'Rating is missing or is not an integer between 1 and 10.',
  })
  @ApiUnauthorizedResponse({
    description: 'Bearer token is missing, invalid, or expired.',
  })
  @ApiNotFoundResponse({
    description: 'Movie does not exist in the local catalog.',
  })
  rate(
    @CurrentUser() user: AuthenticatedUser,
    @Param('movieId', ParseIntPipe) movieId: number,
    @Body() request: RateMovieDto,
  ): Promise<MovieRatingResult> {
    return this.moviesService.rateMovie(user.id, movieId, request.rating);
  }
}
