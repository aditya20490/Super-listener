import { NativeModules } from 'react-native';

const { StartIoModule } = NativeModules;

export function initAds() {
  try {
    StartIoModule?.initAds();
  } catch {}
}

export function showInterstitialAd() {
  try {
    StartIoModule?.showInterstitial();
  } catch {}
}

export async function showRewardedAd() {
  if (!StartIoModule) return false;
  try {
    return await StartIoModule.showRewarded();
  } catch {
    return false;
  }
}
