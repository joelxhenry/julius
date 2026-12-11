import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { IpcChannel } from '../../shared/types/ipc';
import type { Employee } from '../../main/database/schema';

// Employee type without sensitive fields
export type SafeEmployee = Omit<Employee, 'passwordHash'>;

// Default idle timeout: 3 minutes in milliseconds
const DEFAULT_IDLE_TIMEOUT = 3 * 60 * 1000;

interface AuthContextType {
  user: SafeEmployee | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  isSessionValid: boolean;
  idleTimeout: number;
  // Raw timestamp of the last recorded activity. Exposed (in addition to the
  // derived `isSessionValid` snapshot) so a caller can re-check staleness
  // against the current time on its own schedule, without waiting for this
  // provider to re-render - which stops happening once activity events stop.
  lastActivity: number;
  login: (username: string, password: string) => Promise<void>;
  verifyCredentials: (username: string, password: string) => Promise<SafeEmployee>;
  // Establishes the session for an already-verified employee: sets `user`,
  // resets activity, and records the login for the activity log. Separate
  // from `verifyCredentials` so a one-off re-check (e.g. a permission-gate
  // or override prompt) never silently swaps the active session to whoever
  // typed their credentials into that prompt.
  signIn: (employee: SafeEmployee) => Promise<void>;
  logout: (reason?: 'manual' | 'idle_timeout') => void;
  hasPermission: (permissionCode: string) => boolean;
  refreshActivity: () => void;
  setIdleTimeout: (timeout: number) => void;
  updateUser: (user: SafeEmployee) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const AUTH_STORAGE_KEY = 'turbo-julius-auth';
const IDLE_TIMEOUT_KEY = 'turbo-julius-idle-timeout';

interface StoredAuth {
  user: SafeEmployee;
  timestamp: number;
  lastActivity: number;
  sessionId?: number;
}

function employeeDisplayName(employee: SafeEmployee): string {
  return [employee.firstName, employee.lastName].filter(Boolean).join(' ') || employee.username || employee.code;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SafeEmployee | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [lastActivity, setLastActivity] = useState<number>(Date.now());
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [idleTimeout, setIdleTimeoutState] = useState<number>(() => {
    const stored = localStorage.getItem(IDLE_TIMEOUT_KEY);
    return stored ? parseInt(stored, 10) : DEFAULT_IDLE_TIMEOUT;
  });

  // Check if session is still valid based on idle timeout
  const isSessionValid = useCallback(() => {
    if (!user) return false;
    const timeSinceActivity = Date.now() - lastActivity;
    return timeSinceActivity < idleTimeout;
  }, [user, lastActivity, idleTimeout]);

  // Load saved session on mount
  useEffect(() => {
    const loadSavedSession = () => {
      try {
        const stored = localStorage.getItem(AUTH_STORAGE_KEY);
        if (stored) {
          const { user: storedUser, lastActivity: storedLastActivity, sessionId: storedSessionId }: StoredAuth = JSON.parse(stored);

          // Check if session is still valid (within idle timeout)
          const timeSinceActivity = Date.now() - storedLastActivity;
          if (timeSinceActivity < idleTimeout) {
            setUser(storedUser);
            setLastActivity(storedLastActivity);
            setSessionId(storedSessionId ?? null);
          } else {
            // Session expired
            localStorage.removeItem(AUTH_STORAGE_KEY);
          }
        }
      } catch (error) {
        console.error('Failed to load saved session:', error);
        localStorage.removeItem(AUTH_STORAGE_KEY);
      } finally {
        setIsLoading(false);
      }
    };

    loadSavedSession();
  }, [idleTimeout]);

  // Save session to localStorage whenever user or lastActivity changes
  useEffect(() => {
    if (user) {
      const authData: StoredAuth = {
        user,
        timestamp: Date.now(),
        lastActivity,
        sessionId: sessionId ?? undefined,
      };
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(authData));
    }
  }, [user, lastActivity, sessionId]);

  // Refresh activity timestamp
  const refreshActivity = useCallback(() => {
    setLastActivity(Date.now());
  }, []);

  // Set idle timeout
  const setIdleTimeout = useCallback((timeout: number) => {
    setIdleTimeoutState(timeout);
    localStorage.setItem(IDLE_TIMEOUT_KEY, timeout.toString());
  }, []);

  // Establishes the session for an already-verified employee: sets `user`,
  // resets activity, and records the login for the activity log. The only
  // function that mutates the active session - callers that just need to
  // confirm who someone is (without becoming them) must use
  // `verifyCredentials` instead.
  const signIn = useCallback(async (employee: SafeEmployee) => {
    setUser(employee);
    setLastActivity(Date.now());

    // System User Tracking: log this login for the admin-viewable activity log
    try {
      const sessionResult = await window.electron.invoke(IpcChannel.RECORD_USER_LOGIN, {
        employeeId: employee.id,
        employeeName: employeeDisplayName(employee),
        username: employee.username,
      });
      if (sessionResult.success) {
        setSessionId(sessionResult.data.id);
      }
    } catch (trackingError) {
      console.error('Failed to record login activity:', trackingError);
    }
  }, []);

  // Pure credential verification - identifies/re-authenticates an employee
  // for in-app actions (e.g. picking a salesperson, or a route-guard/override
  // prompt) WITHOUT switching the active session. Call `signIn` separately
  // if the intent is to actually log this employee in.
  const verifyCredentials = useCallback(async (username: string, password: string): Promise<SafeEmployee> => {
    try {
      const result = await window.electron.invoke(IpcChannel.AUTHENTICATE_EMPLOYEE, { username, password });

      if (!result.success) {
        throw new Error(result.error || 'Invalid username or password');
      }

      const { employee: verifiedEmployee } = result.data;
      return verifiedEmployee;
    } catch (error) {
      console.error('Credential verification failed:', error);
      throw error;
    }
  }, []);

  // Username/password login (full login): verify then establish the session.
  const login = useCallback(async (username: string, password: string) => {
    try {
      const employee = await verifyCredentials(username, password);
      await signIn(employee);
    } catch (error) {
      console.error('Login failed:', error);
      throw error;
    }
  }, [verifyCredentials, signIn]);

  const logout = useCallback((reason: 'manual' | 'idle_timeout' = 'manual') => {
    if (sessionId != null) {
      window.electron
        .invoke(IpcChannel.RECORD_USER_LOGOUT, { id: sessionId, reason })
        .catch((trackingError) => console.error('Failed to record logout activity:', trackingError));
    }
    setUser(null);
    setSessionId(null);
    setLastActivity(Date.now());
    localStorage.removeItem(AUTH_STORAGE_KEY);
  }, [sessionId]);

  // Update user data (e.g., after profile update)
  const updateUser = useCallback((updatedUser: SafeEmployee) => {
    setUser(updatedUser);
    setLastActivity(Date.now());
  }, []);

  const hasPermission = useCallback((permissionCode: string): boolean => {
    if (!user) return false;

    // ADMIN permission bypasses all checks
    if (user.permissions && typeof user.permissions === 'object') {
      const permissions = user.permissions as Record<string, boolean>;
      if (permissions['ADMIN'] === true) return true;
      return permissions[permissionCode] === true;
    }

    // Default to true if no permissions set (backwards compatibility)
    return true;
  }, [user]);

  const value: AuthContextType = {
    user,
    isAuthenticated: !!user,
    isLoading,
    isSessionValid: isSessionValid(),
    idleTimeout,
    lastActivity,
    login,
    verifyCredentials,
    signIn,
    logout,
    hasPermission,
    refreshActivity,
    setIdleTimeout,
    updateUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return <div>Loading...</div>;
  }

  if (!isAuthenticated) {
    return null;
  }

  return <>{children}</>;
}
