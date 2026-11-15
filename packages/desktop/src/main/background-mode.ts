import { app } from "electron"

// Adapted from x-pdf. Checks must keep painting without activating the app.
export function enterBackgroundMode(): void {
  app.setActivationPolicy("accessory")
  app.commandLine.appendSwitch("disable-renderer-backgrounding")
  app.commandLine.appendSwitch("disable-backgrounding-occluded-windows")
  app.commandLine.appendSwitch("disable-features", "CalculateNativeWindowOcclusion")
}
