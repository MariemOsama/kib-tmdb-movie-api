import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { AuthenticatedUser } from './auth.types.js';

interface AccessTokenPayload {
  sub: number;
  email: string;
}

export const DEFAULT_ACCESS_TOKEN_EXPIRES_IN_SECONDS = 60 * 60;

@Injectable()
export class TokenService {
  readonly expiresInSeconds: number;

  constructor(
    private readonly jwtService: JwtService,
    config: ConfigService,
  ) {
    const configured = Number(config.get<string>('JWT_EXPIRES_IN'));
    this.expiresInSeconds =
      Number.isInteger(configured) && configured > 0
        ? configured
        : DEFAULT_ACCESS_TOKEN_EXPIRES_IN_SECONDS;
  }

  sign(user: AuthenticatedUser): string {
    return this.jwtService.sign({
      sub: user.id,
      email: user.email,
    });
  }

  verify(token: string): AuthenticatedUser {
    try {
      const payload = this.jwtService.verify<AccessTokenPayload>(token);
      return { id: payload.sub, email: payload.email };
    } catch {
      throw new UnauthorizedException('Invalid or expired bearer token');
    }
  }
}
