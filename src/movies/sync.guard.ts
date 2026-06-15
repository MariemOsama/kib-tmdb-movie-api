import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class SyncGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const configuredToken = this.config.get<string>('INTERNAL_SYNC_TOKEN');
    if (!configuredToken) {
      throw new UnauthorizedException(
        'Sync endpoint requires INTERNAL_SYNC_TOKEN to be configured',
      );
    }

    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, string | string[] | undefined> }>();
    const headerToken = getHeaderValue(
      request.headers['x-internal-sync-token'],
    );
    const bearerToken = extractBearerToken(request.headers.authorization);

    if (headerToken === configuredToken || bearerToken === configuredToken) {
      return true;
    }

    throw new UnauthorizedException('Valid internal sync token is required');
  }
}

function extractBearerToken(
  header: string | string[] | undefined,
): string | null {
  const value = getHeaderValue(header);
  if (!value) return null;
  const [scheme, token] = value.split(' ');
  return scheme?.toLowerCase() === 'bearer' && token ? token : null;
}

function getHeaderValue(header: string | string[] | undefined): string | null {
  if (Array.isArray(header)) return header[0] ?? null;
  return header ?? null;
}
