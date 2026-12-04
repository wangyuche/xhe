/** 設計座標(new-pixi.sh --design 寫入)。版面、素材顯示尺寸都以這個座標為準。 */
export const DESIGN: { readonly width: number; readonly height: number } = { width: __DESIGN_W__, height: __DESIGN_H__ };
/** 橫式遊戲:直式畫面顯示旋轉提示並暫停。 */
export const LANDSCAPE = DESIGN.width > DESIGN.height;
/** 正方形設計不限方向(不顯示旋轉提示)。 */
export const ANY_ORIENTATION = DESIGN.width === DESIGN.height;
/**
 * 群組在畫面上相對 manifest 顯示尺寸的最大倍率(含動畫峰值,例如彈跳到 1.2 倍),assets/tier.ts 選級別用(PX-RES-09)。
 * 沒列的群組 = 1。例:`{ hud: 1.2 }`。
 */
export const GROUP_MAX_SCALE: Readonly<Record<string, number>> = {};

/**
 * 特效光的顏色(PX-FX-02):依素材主色,只在這裡定義。key = 素材 id(或專案自訂的符號 key)。
 * `main` 給光暈 / 放射光 / 光環,`light` 給星芒 / 火花 / 掃光。
 * FX_TRIGGERS = **所有會傳進 fxTint() 的 key**(每個會觸發特效演出的素材 id);src/config/fx-tint.test.ts 檢查每個都在 FX_TINT 裡(沒有 fallback 色)。
 * 新增會觸發演出的素材時,同時加進 FX_TRIGGERS 與 FX_TINT;沒列進來的 key 只會在執行到時由 fxTint() 丟錯。
 */
export interface FxTint { readonly main: number; readonly light: number }
export const FX_TRIGGERS: readonly string[] = [];
export const FX_TINT: Readonly<Record<string, FxTint>> = {};
/** 沒有設定色的 key 直接丟錯(不靜默變成白光);上線前由 fx-tint.test.ts 擋下。 */
export function fxTint(key: string): FxTint {
  const t = Object.prototype.hasOwnProperty.call(FX_TINT, key) ? FX_TINT[key] : undefined; // 'constructor' etc. are not colours
  if (!t) throw new Error(`FX_TINT has no colour for "${key}" (PX-FX-02: add it in src/config/design.ts)`);
  return t;
}
