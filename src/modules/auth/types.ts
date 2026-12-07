export interface AuthUser {
  id: string;
  email: string;
  username: string;
  role: 'USER' | 'ADMIN';
  avatarUrl?: string | null;
  bio?: string | null;
  createdAt: Date;
}

export interface AuthResponse {
  user: AuthUser;
  token: string;
}

export interface RegisterInput {
  email: string;
  username: string;
  password: string;
  avatarUrl?: string;
  bio?: string;
}

export interface LoginInput {
  identifier: string; // email or username
  password: string;
}
