import { ConfigManager } from '../config/ConfigManager';
import { testDatabaseConnection } from '../database';
import { DatabaseConfig } from '../config/types';

export class DatabaseSettingsService {
  private configManager: ConfigManager;

  constructor() {
    this.configManager = new ConfigManager();
  }

  async getConfig(): Promise<Omit<DatabaseConfig, 'password'>> {
    const config = this.configManager.load();
    const { password, ...safeConfig } = config.database;
    return safeConfig;
  }

  async updateConfig(newConfig: DatabaseConfig): Promise<void> {
    if (!Number.isInteger(newConfig.port) || newConfig.port < 1 || newConfig.port > 65535) {
      throw new Error('Port must be a whole number between 1 and 65535');
    }
    if (
      newConfig.maxConnections != null &&
      (!Number.isInteger(newConfig.maxConnections) || newConfig.maxConnections < 1)
    ) {
      throw new Error('Max connections must be a whole number of 1 or more');
    }

    const config = this.configManager.load();
    // `getConfig()` never sends the real password to the renderer, so a save
    // where the password field was left blank must keep the stored password
    // rather than overwrite it with empty - otherwise every save without
    // retyping the password silently breaks the next connection attempt.
    const password = newConfig.password ? newConfig.password : config.database.password;
    config.database = { ...newConfig, password };
    this.configManager.save(config);
  }

  async testConnection(
    testConfig: DatabaseConfig
  ): Promise<{ success: boolean; error?: string }> {
    // Same blank-password-means-"keep existing" convention as updateConfig,
    // so testing without retyping the password tests the real stored one.
    const password = testConfig.password
      ? testConfig.password
      : this.configManager.load().database.password;
    return await testDatabaseConnection({ ...testConfig, password });
  }
}
