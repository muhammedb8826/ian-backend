import { User } from '../entities/user.entity';

export type SafeUser = Omit<User, 'password' | 'passwordRT' | 'confirm_password'>;

export function sanitizeUser(user: User | null | undefined): SafeUser | null {
  if (!user) return null;
  const {
    password: _password,
    passwordRT: _passwordRT,
    confirm_password: _confirm,
    ...safe
  } = user as User & Record<string, unknown>;
  return safe as SafeUser;
}

export function sanitizeUsers(users: User[]): SafeUser[] {
  return users.map((user) => sanitizeUser(user)!);
}
