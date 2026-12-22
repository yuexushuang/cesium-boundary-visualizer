import { CbvError } from './cbv-error';
import {
  CSS_COLOR_PATTERN,
  EFFECT_FIELD_REGISTRY,
  type EffectConfig,
  type EffectFieldDef,
} from './registry';

/** 错误信息里的值描述：安全呈现任意非法值（不抛 JSON.stringify 类异常） */
function describeValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'string') return `'${value}'`;
  if (typeof value === 'bigint') return `${value}n`;
  if (typeof value === 'object') return Array.isArray(value) ? 'an array' : 'an object';
  return String(value);
}

function fail(code: string, message: string): never {
  throw new CbvError(code, message);
}

/**
 * 校验效果配置（E01-REQ-15；注册表驱动、零新增依赖 AD-13）。
 *
 * - 失败 throws CbvError（英文 message + CBV-xxx），不修改调用方输入；
 * - 整体原子：任何字段失败即整份配置拒绝，不产生半应用状态；
 * - 缺省字段补注册表默认值。
 */
export function validateEffectConfig(raw: unknown): EffectConfig {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    fail('CBV-400', `Effect config must be a JSON object; received: ${describeValue(raw)}.`);
  }
  const input = raw as Record<string, unknown>;

  // ---- 未知字段：严格拒绝并报出字段名（防拼写错误被静默忽略）----
  for (const key of Object.keys(input)) {
    if (!(key in EFFECT_FIELD_REGISTRY)) {
      fail('CBV-404', `Unknown effect config field: '${key}'.`);
    }
  }

  // ---- 效果字段：缺省补默认；类型 / 范围 / 颜色格式 / 枚举逐字段校验 ----
  const output: Record<string, unknown> = {};
  // 按 EffectFieldDef 联合类型遍历（保留 enum 分支的兼容性：当前注册表无枚举字段）
  for (const [name, def] of Object.entries(EFFECT_FIELD_REGISTRY) as Array<[string, EffectFieldDef]>) {
    if (!(name in input)) {
      output[name] = def.default; // 缺省字段补 DEFAULT_EFFECT_CONFIG
      continue;
    }
    const value = input[name];
    switch (def.type) {
      case 'number': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          fail('CBV-405', `Field '${name}' must be a finite number; received: ${describeValue(value)}.`);
        }
        if (value < def.min || value > def.max) {
          fail(
            'CBV-406',
            `Field '${name}' is out of range: expected ${def.min} to ${def.max} ${def.unit}, received ${value}.`,
          );
        }
        break;
      }
      case 'color': {
        if (typeof value !== 'string') {
          fail('CBV-405', `Field '${name}' must be a color string; received: ${describeValue(value)}.`);
        }
        if (!CSS_COLOR_PATTERN.test(value)) {
          fail(
            'CBV-406',
            `Field '${name}' has an invalid color format: expected #RRGGBB or #RRGGBBAA, received ${describeValue(value)}.`,
          );
        }
        break;
      }
      case 'boolean': {
        if (typeof value !== 'boolean') {
          fail('CBV-405', `Field '${name}' must be a boolean; received: ${describeValue(value)}.`);
        }
        break;
      }
      case 'enum': {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          fail(
            'CBV-405',
            `Field '${name}' must be one of the enum values [${def.enum.join(', ')}]; received: ${describeValue(value)}.`,
          );
        }
        if (!(def.enum as readonly number[]).includes(value)) {
          fail('CBV-406', `Field '${name}' must be one of the enum values [${def.enum.join(', ')}]; received ${value}.`);
        }
        break;
      }
    }
    output[name] = value;
  }
  return output as EffectConfig;
}
