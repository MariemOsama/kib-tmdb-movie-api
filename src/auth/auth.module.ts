import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { DatabaseModule } from '../database/database.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthRepository } from './auth.repository.js';
import { AuthService } from './auth.service.js';
import { PasswordService } from './password.service.js';
import {
  DEFAULT_ACCESS_TOKEN_EXPIRES_IN_SECONDS,
  TokenService,
} from './token.service.js';

@Module({
  imports: [
    DatabaseModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const configured = Number(config.get<string>('JWT_EXPIRES_IN'));
        const expiresIn =
          Number.isInteger(configured) && configured > 0
            ? configured
            : DEFAULT_ACCESS_TOKEN_EXPIRES_IN_SECONDS;
        return {
          secret:
            config.get<string>('JWT_SECRET') ??
            'local-development-jwt-secret-change-me',
          signOptions: { expiresIn },
        };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthGuard,
    AuthRepository,
    AuthService,
    PasswordService,
    TokenService,
  ],
  exports: [AuthGuard, TokenService],
})
export class AuthModule {}
