import { Entity, Column, PrimaryColumn, CreateDateColumn, UpdateDateColumn } from 'typeorm';

/**
 * Dashboard module-visibility settings (main connection, singleton row id=1): which
 * sidebar menus the dashboard shows. `enabledModules` holds nav keys (see
 * UI_MODULE_KEYS in ui-settings.service); null means every module is enabled — the
 * backward-compatible default for installs that never saved a restriction. The
 * `dashboard` key is core and always rendered by the dashboard regardless of this
 * list. UI_ENABLED_MODULES in the environment overrides the stored list at read
 * time (see UiSettingsService.getEffective).
 */
@Entity('ui_settings')
export class UiSettings {
  /** Singleton: the one settings row always carries id 1. */
  @PrimaryColumn({ type: 'int' })
  id!: number;

  /** Enabled nav keys; null = all modules enabled. */
  @Column({ type: 'simple-json', nullable: true })
  enabledModules!: string[] | null;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
