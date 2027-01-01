/**
 * ST-LifeLink · 地图 / 打车 / 外卖三端界面壳
 * 三个 App 均已由真身接管：地图 → ui-geo.js（L6）、打车 → ui-ride.js（L8）、外卖 → ui-food.js（L7）。
 * 本文件只保留壳层委托入口，供 ui-shell.js 统一挂载。
 */

import { renderMapApp } from './ui-geo.js';
import { renderRideApp } from './ui-ride.js';
import { renderFoodApp } from './ui-food.js';

/** 地图 App：L6 地点底座真身（ui-geo.js） */
export function renderMapShellApp(root) {
    renderMapApp(root);
}

/** 打车 App：L8 真身（ui-ride.js），估价 / 司机 AI / 行程状态机由 ride-engine 承担 */
export function renderRideShellApp(root) {
    renderRideApp(root);
}

/** 外卖 App：L7 真身（ui-food.js），商家菜品 AI / 订单状态机 / 扣款由 food-engine 承担 */
export function renderFoodShellApp(root) {
    renderFoodApp(root);
}
