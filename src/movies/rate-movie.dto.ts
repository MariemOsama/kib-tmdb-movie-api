import { IsInt, Max, Min } from 'class-validator';

export class RateMovieDto {
  @IsInt({ message: 'Rating must be an integer' })
  @Min(1, { message: 'Rating must be at least 1' })
  @Max(10, { message: 'Rating must be at most 10' })
  rating!: number;
}
