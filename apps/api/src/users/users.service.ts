import { ConflictException, Inject, Injectable } from "@nestjs/common";
import { Database } from "../database/database";
import { hashPassword } from "./password";
import type { RegisterDto } from "./register.dto";

interface UserRow {
  id: string;
  email: string;
  created_at: Date;
}

export interface RegisteredUser {
  id: string;
  email: string;
  createdAt: string;
}

@Injectable()
export class UsersService {
  constructor(@Inject(Database) private readonly database: Database) {}

  async register(input: RegisterDto): Promise<RegisteredUser> {
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    const result = await this.database.query<UserRow>(
      `INSERT INTO app.users (email, password_hash)
       VALUES ($1, $2)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, email, created_at`,
      [email, passwordHash],
    );
    const user = result.rows[0];
    if (!user) throw new ConflictException();
    return {
      id: user.id,
      email: user.email,
      createdAt: user.created_at.toISOString(),
    };
  }
}
