import React, { createContext, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import { User } from '../types';

interface AuthContextValue {
  user: User | null;
  demoUsers: User[];
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  quickSwitch: (email: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [demoUsers, setDemoUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const init = async () => {
      try {
        const demos = await apiRequest<{ users: User[] }>('/auth/demo-users', { token: null });
        setDemoUsers(demos.users);
      } catch {
        // Ignore if server unavailable during boot
      }

      const token = localStorage.getItem('rodic_token');
      if (token) {
        try {
          const me = await apiRequest<{ user: User }>('/auth/me');
          setUser(me.user);
        } catch {
          localStorage.removeItem('rodic_token');
        }
      }
      setLoading(false);
    };
    init();
  }, []);

  const login = async (email: string, password: string) => {
    const res = await apiRequest<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      token: null,
      body: JSON.stringify({ email, password }),
    });
    localStorage.setItem('rodic_token', res.token);
    setUser(res.user);
  };

  const quickSwitch = async (email: string) => {
    await login(email, 'password123');
  };

  const logout = () => {
    localStorage.removeItem('rodic_token');
    setUser(null);
  };

  return (
    <AuthContext.Provider value={{ user, demoUsers, loading, login, quickSwitch, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
